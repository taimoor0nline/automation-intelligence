-- Same words as the environment form's switch ("Allow tests that change or delete data") in the scenarios of 081
-- (082 looked for the words with plain quotes, which the stored JSON text escapes).
update security_scenarios set preconditions=replace(preconditions::text,'Allow tests that change data','Allow tests that change or delete data')::jsonb
where project_id is null and id in ('METHOD-001','MASS-001','UPLOAD-001','RATE-001') and preconditions::text like '%Allow tests that change data%';
