# TestNexus in Docker: the server, the web pages, the test engine (Cypress with Google Chrome) and the code scan tools,
# in one image. The database is not inside: give its address and the keys when the container starts.
#
# Build:
#   docker build -t testnexus .
# Start:
#   docker run -d --name testnexus -p 5000:5000 --shm-size=1g --env-file .env \
#     -v testnexus-files:/app/automation-system/artifacts testnexus
# Then open http://localhost:5000 (or the server's address).
#
#   --shm-size=1g   Chrome needs more shared memory than Docker's 64 MB, or it can crash during test runs.
#   -v testnexus-files:…   keeps screenshots, videos and HTML reports when the container is replaced by a new version.
#   .env            the same settings as without Docker (see .env.example). Inside the container "localhost" is the
#                   container itself: in DATABASE_URL (and other addresses) use the server's address, or
#                   host.docker.internal for a database on the same computer (Docker Desktop).

# Google Chrome and the scanners are built for normal (x86-64) servers; on ARM computers Docker runs this image emulated.
FROM --platform=linux/amd64 node:24-bookworm-slim
# A failed download in a pipe (curl … | tar) stops the build at once with a clear error.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Google Chrome and the system libraries the test engine needs (screen-less runs use Xvfb), git for repositories,
# and Python for the code quality checks.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg git xvfb xauth python3 python3-pip \
    libgtk2.0-0 libgtk-3-0 libgbm1 libnotify4 libnss3 libxss1 libasound2 libxtst6 fonts-liberation \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && rm -rf /var/lib/apt/lists/*

# Code scan tools (Code scans tab), the same versions as on the development scanner host:
# OpenGrep (code problems, accessibility in code), Trivy (risky libraries, Docker / Kubernetes settings),
# Gitleaks (secrets), Lizard (code quality).
ARG OPENGREP_VERSION=1.33.1
ARG TRIVY_VERSION=0.76.1
ARG GITLEAKS_VERSION=8.30.1
ARG LIZARD_VERSION=1.26.1
RUN curl -fsSL -o /usr/local/bin/opengrep "https://github.com/opengrep/opengrep/releases/download/v${OPENGREP_VERSION}/opengrep_manylinux_x86" \
 && chmod +x /usr/local/bin/opengrep \
 && curl -fsSL "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_Linux-64bit.tar.gz" | tar -xz -C /usr/local/bin trivy \
 && curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" | tar -xz -C /usr/local/bin gitleaks \
 && pip3 install --no-cache-dir --break-system-packages "lizard==${LIZARD_VERSION}" \
 && opengrep --version && trivy --version && gitleaks version && lizard --version

# The app runs as the normal "node" user, not as root.
ENV NODE_ENV=production \
    HOME=/home/node \
    CYPRESS_CACHE_FOLDER=/home/node/.cache/Cypress \
    SERVER_HOST=0.0.0.0 \
    SERVER_PORT=5000 \
    AUTOMATION_BROWSER=chrome \
    AUTOMATION_HEADED=false \
    CI_SCANNER_RUNNER=local
WORKDIR /app
RUN chown node:node /app
USER node

# Libraries first (this layer is reused while package files do not change). The server needs only its own
# libraries; the test engine (automation-system) needs its development tools too, as with npm install.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --chown=node:node automation-system/package.json automation-system/package-lock.json automation-system/
RUN npm ci --prefix automation-system --include=dev && npx --prefix automation-system cypress verify

# The rest of the app (.dockerignore keeps out .env, node_modules, test results and other local files).
COPY --chown=node:node . .

# Accessibility checkers for React, Vue and Angular code (Code scans → Accessibility), installed in $HOME/tn-tools.
# Windows line endings are removed first (Git on Windows can save the script with them, and bash stops on them).
RUN sed -i 's/\r$//' server/services/codeIntelligence/tools/a11y-eslint/install.sh \
 && bash server/services/codeIntelligence/tools/a11y-eslint/install.sh

# Screenshots, videos and HTML reports are saved here: keep this folder in a volume (see -v at the top).
RUN mkdir -p automation-system/artifacts
VOLUME ["/app/automation-system/artifacts"]

EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD curl -fsS http://localhost:5000/health > /dev/null || exit 1

# On start: update the database (only new migrations; safe to repeat), then start TestNexus.
# RUN_MIGRATIONS=false skips the update (for example when it is done separately).
# Needed at start (in .env or -e): DATABASE_URL, JWT_SECRET, TESTNEXUS_CREDENTIAL_KEY (the same key as before, or saved
# Jira tokens and test passwords cannot be opened), the AI keys (QWEN_API_KEY …), CODE_INTELLIGENCE_ENABLED=true
# for code scans, and PUBLIC_BASE_URL (TestNexus's public address, for Scan on push with GitHub / GitLab and for the
# MCP connector at /mcp; MCP_ENABLED=false turns that off). See .env.example.
CMD ["sh", "-c", "if [ -n \"$DATABASE_URL\" ] && [ \"$RUN_MIGRATIONS\" != \"false\" ]; then node server/db/migrate.js || exit 1; fi; exec node server/index.js"]
