#!/bin/sh
# Build on the target architecture. Inputs are independently provisioned public pins,
# an exact PR2 handoff, and the trusted Linux Node executable from the build environment.
set -eu
test "$#" = 4 || { echo "usage: $0 PINS BUNDLE NODE EMPTY_OUTPUT_DIRECTORY" >&2; exit 2; }
pins=$(realpath "$1")
bundle=$(realpath "$2")
node=$(realpath "$3")
mkdir "$4"
out=$(realpath "$4")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root=$work/pkg
lib=$root/usr/lib/agy-family
install -d "$root/DEBIAN" "$lib/baseline" "$root/usr/bin" "$root/lib/systemd/system" "$root/etc/agy-family"
install -m755 "$node" "$lib/node"
install -m755 packaging/linux/launcher "$root/usr/bin/agy-family"
install -m644 packaging/linux/*.mjs packaging/linux/unpack.py "$lib"
for file in packages/core/src/release-version.mjs packages/cli/src/trusted-release.mjs; do
  install -Dm644 "$file" "$lib/$file"
done
install -m644 "$pins" "$root/etc/agy-family/test-release-pins.json"
# Build-time verification uses the same verifier and independent baseline pins as first install.
install -m644 "$pins" "$lib/packages/cli/src/test-release-pins.json"
mkdir -p "$lib/scripts"
cp scripts/verify-test-bundle.mjs "$lib/scripts/"
"$node" --input-type=module -e 'const {verifyTestBundle}=await import(process.argv[1]); verifyTestBundle(process.argv[2])' "$lib/scripts/verify-test-bundle.mjs" "$bundle"
rm -r "$lib/scripts" "$lib/packages/cli/src/test-release-pins.json"
ln -s /etc/agy-family/test-release-pins.json "$lib/packages/cli/src/test-release-pins.json"
install -m644 "$bundle"/artifact.tgz "$bundle"/event.json "$bundle"/release.json "$lib/baseline/"
install -m644 packaging/linux/machine.json "$root/etc/agy-family/"
install -m644 packaging/linux/agy-family-machine.service "$root/lib/systemd/system/"
install -m755 packaging/linux/postinst packaging/linux/prerm packaging/linux/postrm "$root/DEBIAN/"
echo /etc/agy-family/machine.json > "$root/DEBIAN/conffiles"
cat > "$root/DEBIAN/control" <<CONTROL
Package: agy-family-machine-test
Version: 1.0~test1
Architecture: $(dpkg --print-architecture)
Maintainer: agy-family maintainers <maintainers@example.invalid>
Depends: systemd, init-system-helpers, adduser, util-linux, python3, ca-certificates, libc6, libstdc++6, libgcc-s1
Description: agy-family machine updater with test-channel trust
CONTROL
dpkg-deb --root-owner-group -Zgzip --build "$root" "$out/agy-family-machine-test.deb"
# Each build creates a disposable signing identity; only its public certificate leaves the temporary directory.
export GNUPGHOME=$work/gnupg
mkdir -m700 "$GNUPGHOME"
gpg --batch --passphrase '' --quick-generate-key 'agy-family disposable package test' ed25519 sign 1d
gpg --batch --armor --export > "$out/test-package-key.asc"
gpg --batch --detach-sign "$out/agy-family-machine-test.deb"
gpg --batch --verify "$out/agy-family-machine-test.deb.sig" "$out/agy-family-machine-test.deb"
