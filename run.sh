#!/bin/bash
# Auto-restart wrapper for codeClaw
# Usage: ./run.sh
# The bot can trigger a restart by exiting (e.g. /restart command)
# Stops if the bot crashes 3 times in quick succession (< 5 seconds)

cd "$(dirname "$0")"

FAIL_COUNT=0

while true; do
  START_TIME=$(date +%s)
  echo "[runner] Starting codeClaw..."
  npm start
  EXIT_CODE=$?
  END_TIME=$(date +%s)
  RUNTIME=$((END_TIME - START_TIME))

  if [ $RUNTIME -lt 5 ]; then
    FAIL_COUNT=$((FAIL_COUNT + 1))
    echo "[runner] Crashed after ${RUNTIME}s (fail ${FAIL_COUNT}/3)"
    if [ $FAIL_COUNT -ge 3 ]; then
      echo "[runner] Too many rapid crashes. Stopping. Fix the code and run again."
      exit 1
    fi
  else
    FAIL_COUNT=0
  fi

  echo "[runner] Restarting in 2s... (exit code: ${EXIT_CODE})"
  sleep 2
done
