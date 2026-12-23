const persistence = require('../services/persistenceService');
const db = require('../db');
const canonicalArtifacts = require('../services/canonicalArtifactStore');
const behaviorRuleStore = require('../services/behaviorRuleStore');
const { getSession, hydrateSession, isHydrated, markHydrated } = require('../data/sessionStore');
const { applyProjectWorkflow } = require('../services/projectWorkflowAutomation');

function resolveSessionId(req) {
  const id = String(req.body?.sessionId || req.params?.sessionId || req.query?.sessionId || '').trim();
  if (id) return id;
  // REST API test sessions carry their id in the address (/api/rest/sessions/<id>/generate or /run), not in the body.
  const m = /^\/api\/rest\/sessions\/([^/]+)\//.exec(String(req.path || ''));
  return m ? decodeURIComponent(m[1]).trim() : '';
}

async function saveNormalizedRun(sessionId, session, userId) {
  const last = session.lastResults;
  if (!last?.summary || !last?.runNumber) return;
  const runId = await persistence.persistRun({ sessionId, session, runNumber: last.runNumber, summary: last.summary, approvedIds: session.approvedIds || [], userId: userId || session.createdBy || null });
  if (runId && Array.isArray(session.failureAnalyses) && session.failureAnalyses.length) await persistence.persistAnalyses(runId, session.failureAnalyses);
}

async function sessionPersistence(req, res, next) {
  const sessionId = resolveSessionId(req);
  if (!sessionId) return next();
  if (db.isEnabled() && !persistence.enabled()) {
    return res.status(503).json({
      reply: 'Persistent mode is enabled, but DATABASE_URL is not configured.',
      code: 'PERSISTENT_MODE_NOT_CONFIGURED',
    });
  }
  if (!persistence.enabled()) return next();

  try {
    if (!isHydrated(sessionId)) {
      const stored = await persistence.loadSession(sessionId);
      const session = stored ? hydrateSession(sessionId, stored) : getSession(sessionId);
      if (!stored) markHydrated(sessionId);
      // REST runs stored before this point already had their chance at tasks: only new runs create them.
      if (stored && session.targetType === 'REST' && session.workflowAppliedRun == null) session.workflowAppliedRun = session.lastResults?.runNumber || 0;
      try {
        const artifacts = await canonicalArtifacts.load(sessionId);
        canonicalArtifacts.applyLoadedArtifacts(session, artifacts);
      } catch (err) {
        console.error('[session-persistence] canonical artifact rehydrate skipped', err.message);
      }
      try {
        const ruleState = await behaviorRuleStore.load(sessionId);
        if (ruleState) {
          session.behaviorRules = ruleState.rules || [];
          session.behaviorRuleConflicts = ruleState.conflicts || [];
        }
      } catch (err) {
        // Older DBs continue in session-only rule mode until migration 012 is applied.
        console.error('[session-persistence] behavior rule rehydrate skipped', err.message);
      }
    }
  } catch (err) {
    console.error('[session-persistence] rehydrate failed', err);
    if (db.isEnabled()) {
      return res.status(503).json({
        reply: 'Persistent session state could not be loaded from PostgreSQL. No in-memory fallback was used.',
        code: 'PERSISTENT_SESSION_REHYDRATION_FAILED',
      });
    }
  }

  const requestUserId = req.user?.sub || null;
  res.on('finish', () => {
    const session = getSession(sessionId);
    if (!session.createdBy && requestUserId) session.createdBy = requestUserId;
    persistence.persistSession(sessionId, session, { projectId: session.projectId, repositoryId: session.repositoryId, userId: session.createdBy || requestUserId })
      .then(() => persistence.persistTestCases(sessionId, session.testCases || []))
      .then(async () => {
        try { await canonicalArtifacts.persistAll(sessionId, session); }
        catch (err) { console.error('[session-persistence] canonical artifact save skipped', err.message); }
      })
      .then(async () => {
        try { await behaviorRuleStore.persist(sessionId, session.behaviorRules || [], session.behaviorRuleConflicts || [], session.testCases || []); }
        catch (err) { console.error('[session-persistence] behavior rule save skipped', err.message); }
      })
      .then(() => saveNormalizedRun(sessionId, session, requestUserId))
      .then(async () => {
        // A finished REST API run: failed API tests become developer tasks (and passed retests close them), like website runs.
        // Once per run: the session is saved again on later requests, which must not count the same failure twice.
        const runNumber = session.lastResults?.runNumber;
        if (session.targetType !== 'REST' || !runNumber || session.workflowAppliedRun === runNumber) return;
        session.workflowAppliedRun = runNumber;
        try { await applyProjectWorkflow({ sessionId, projectId: session.projectId, runNumber, executedBy: requestUserId || session.createdBy || null }); }
        catch (err) { console.error('[project-workflow] REST run tasks failed', err.message); }
      })
      .catch((err) => console.error('[session-persistence] save failed', err));
  });
  next();
}

module.exports = sessionPersistence;
