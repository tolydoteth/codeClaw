#!/bin/bash
# Start Dino's dedicated Chrome instance with remote debugging.
# Uses a separate profile at ~/.dino-chrome so it doesn't interfere
# with your regular Chrome. Log into your accounts once in this Chrome
# and your sessions will persist across restarts.
#
# Your regular Chrome can run alongside this one - they don't conflict.
# Use "open -n" to force a new instance so macOS doesn't just focus the existing one.

DINO_CHROME="$HOME/.dino-chrome"
mkdir -p "$DINO_CHROME"

# Check if Dino's Chrome is already running
if curl -s http://localhost:9222/json/version > /dev/null 2>&1; then
  echo "Dino's Chrome is already running on port 9222"
  exit 0
fi

# Start as a new instance (-n) so it can run alongside regular Chrome
open -n -a "Google Chrome" --args \
  --remote-debugging-port=9222 \
  --user-data-dir="$DINO_CHROME"

# Wait for it to be ready
for i in $(seq 1 10); do
  if curl -s http://localhost:9222/json/version > /dev/null 2>&1; then
    echo "Dino's Chrome started with remote debugging on port 9222"
    echo "Profile: $DINO_CHROME"
    exit 0
  fi
  sleep 1
done

echo "Warning: Chrome started but CDP port 9222 not responding yet"
