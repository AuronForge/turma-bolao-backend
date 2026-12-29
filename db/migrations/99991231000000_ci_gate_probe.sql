-- Temporary CI-only negative probe; removed before review. Never apply to an environment.
-- migrate:up transaction:false
SELECT 1;

-- migrate:down transaction:false
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='intentional CI gate probe';
