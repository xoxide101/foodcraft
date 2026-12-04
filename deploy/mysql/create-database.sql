-- ============================================================================
-- FoodCraft — MySQL / MariaDB Database & Least-Privilege User Bootstrap
-- ============================================================================
-- Run this once as root/admin on your MySQL / MariaDB server (e.g. 192.168.43.8).
-- Replace 'CHANGE_ME_STRONG_PASSWORD' before executing.
-- After running this, load `db/schema.mysql.sql` (or click "Initialize Schema"
-- inside FoodCraft -> Import & SQL -> Server, Docker & MySQL).
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `foodcraft`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- Allow access from Docker containers and LAN clients on 192.168.43.% as well as localhost.
CREATE USER IF NOT EXISTS 'foodcraft'@'localhost' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';
CREATE USER IF NOT EXISTS 'foodcraft'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';
CREATE USER IF NOT EXISTS 'foodcraft'@'192.168.43.%' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';
CREATE USER IF NOT EXISTS 'foodcraft'@'172.%' IDENTIFIED BY 'CHANGE_ME_STRONG_PASSWORD';

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES
  ON `foodcraft`.* TO 'foodcraft'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES
  ON `foodcraft`.* TO 'foodcraft'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES
  ON `foodcraft`.* TO 'foodcraft'@'192.168.43.%';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES, CREATE TEMPORARY TABLES
  ON `foodcraft`.* TO 'foodcraft'@'172.%';

FLUSH PRIVILEGES;

-- Quick verification
SHOW DATABASES LIKE 'foodcraft';
