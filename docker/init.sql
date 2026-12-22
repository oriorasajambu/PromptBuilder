-- Tests wipe their databases, so they get their own.
CREATE DATABASE IF NOT EXISTS promptbuilder_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON promptbuilder_test.* TO 'promptbuilder'@'%';
CREATE DATABASE IF NOT EXISTS promptbuilder_e2e_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON promptbuilder_e2e_test.* TO 'promptbuilder'@'%';
