#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  Chưa cài Node.js. Hãy tải và cài bản LTS tại: https://nodejs.org"
  echo "  Cài xong, nhấp đúp lại file start.command này."
  echo ""
  open "https://nodejs.org"
  read -p "Nhấn Enter để đóng..."
  exit 1
fi
node server.js
