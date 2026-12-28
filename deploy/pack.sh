#!/usr/bin/env bash
# Pack one commit for a server: deploy/pack.sh <git-dir-or-checkout> <commit> <out.tar>
# Only APP_PATHS go in, taken from git and never from a working tree. The result is scanned for secret-shaped
# text, and any unreviewed hit stops it. Used by deploy.sh (the live site) and staging-update.sh.
set -euo pipefail
repo=${1:?usage: deploy/pack.sh <repo> <commit> <out.tar>}; sha=${2:?commit}; out=${3:?out.tar}
APP_PATHS=(app.js package.json package-lock.json lib modules packages sites LICENSE THIRD-PARTY-NOTICES.md
  deploy/backup.sh deploy/restore.sh)
# Reviewed false positives: path<TAB>exact phrase. A row exempts only that phrase on that file.
ALLOW=$'lib/mail.js\tauthorization: `Bearer ${apiKey}`
lib/mail.js\tapiKey, from, fetchImpl
lib/mail.js\tif (!apiKey) {
lib/mail.js\tThe Resend sender needs RESEND_API_KEY
lib/mail.js\t// RESEND_API_KEY, CHURCH_MAIL_FROM: Resend only
lib/mail.js\tapiKey: env.RESEND_API_KEY,
modules/church-signin/index.js\t// Passwordless sign-in
modules/church-signin/index.js\tpassword: crypto.randomBytes(48)
modules/church-site/i18n/church/en.json\tThere is no password.
modules/@apostrophecms/mcp/index.js\tkeyCount: self.apiKeys.size,
lib/signin.js\t\'?\'}token=${encodeURIComponent(token)}'
PATTERNS='client_secret|GOCSPX-|api[_-]?key|BEGIN [A-Z ]*PRIVATE KEY|refresh_token|AKIA[0-9A-Z]{16}|Bearer |password|token='

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
git -C "$repo" archive --format=tar "$sha" "${APP_PATHS[@]}" >"$work/app.tar"
mkdir "$work/x"; tar -xf "$work/app.tar" -C "$work/x"
echo "pack $sha: $(find "$work/x" -type f | wc -l | tr -d ' ') files"

# Secret scan of exactly what ships.
fail=0
while IFS= read -r hit; do
  file=${hit%%:*}; rest=${hit#*:}; line=${rest%%:*}; text=${rest#*:}
  while IFS=$'\t' read -r path phrase; do
    [ "$file" = "$path" ] && text=${text//"$phrase"/}
  done <<<"$ALLOW"
  if printf '%s\n' "$text" | grep -qiE "$PATTERNS"; then echo "secret-shaped text in $file:$line (not printed)"; fail=1; fi
done < <(cd "$work/x" && grep -rniIE "$PATTERNS" . | sed 's|^\./||' || true)
[ "$fail" = 0 ] || { echo "ABORT: unreviewed hit. Remove it, or review it and add a row to ALLOW." >&2; exit 1; }

mv "$work/app.tar" "$out"
