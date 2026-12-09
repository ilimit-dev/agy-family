#!/bin/sh
# Destructive package lifecycle assertions, exclusively in an explicitly selected disposable guest.
set -eu
test "$1" = --disposable-guest
out=$(realpath "$2")
pkg=agy-family-machine-test
state=/var/lib/agy-family
deb=$out/$pkg.deb
keyring=$(mktemp -d)
trap 'rm -rf "$keyring"' EXIT
gpg --batch --homedir "$keyring" --import "$out/test-package-key.asc"
gpg --batch --homedir "$keyring" --verify "$deb.sig" "$deb"
echo tampered > "$keyring/wrong.deb"
if gpg --batch --homedir "$keyring" --verify "$deb.sig" "$keyring/wrong.deb"; then exit 1; fi
systemctl stop agy-family-machine
before=$(sha256sum "$state/private/trust.db" "$state/private/journal.json" "$state/private/enrollment.json")
dpkg --remove "$pkg"
test ! -e /usr/bin/agy-family
test "$(sha256sum "$state/private/trust.db" "$state/private/journal.json" "$state/private/enrollment.json")" = "$before"
dpkg -i "$deb"
test "$(sha256sum "$state/private/trust.db" "$state/private/journal.json" "$state/private/enrollment.json")" = "$before"
dpkg --purge "$pkg"
test ! -e "$state"
test ! -e /usr/lib/agy-family/versions
test ! -e /etc/agy-family/machine.json
if getent passwd agy-family; then exit 1; fi
echo 'PASS signature rejection, remove preserves state, reinstall retains trust, purge'
