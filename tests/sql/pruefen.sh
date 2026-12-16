#!/usr/bin/env bash
# Prüft supabase/schema.sql gegen ein lokales Postgres (nicht gegen Supabase selbst).
# Erwartet ein laufendes Postgres; Verbindung über die üblichen PG*-Variablen,
# z. B. PGHOST=/var/tmp/wandpg PGPORT=54329 PGUSER=postgres tests/sql/pruefen.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="wand_regeln_test_$$"
export PGOPTIONS="-c client_min_messages=warning"
psql -q -d postgres -c "create database $DB" >/dev/null
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/supabase-nachbau.sql >/dev/null
# Zweimal ausführen: Das Schema muss sich wiederholen lassen.
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/schema.sql >/dev/null
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/schema.sql >/dev/null
psql -q -v ON_ERROR_STOP=1 -At -d "$DB" -f tests/sql/regeln-test.sql | tail -1
