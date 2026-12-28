# L'entrypoint ufficiale di PostgreSQL carica questo file al primo avvio.
(
  FOLLOW_DB_PASSWORD="$(cat /run/follow/postgres-app.secret)"
  export FOLLOW_DB_PASSWORD
  docker_process_sql -f /run/follow/10-follow-role.sql
)
