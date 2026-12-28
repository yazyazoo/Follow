-- Provisioning del solo database vuoto del container.
\set ON_ERROR_STOP on
\getenv follow_db_password FOLLOW_DB_PASSWORD

CREATE ROLE follow_service WITH LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'follow_db_password';
ALTER DATABASE follow_service OWNER TO follow_service;
