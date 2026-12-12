#!/usr/bin/env bash
set -euo pipefail

# Build a sideloadable Meta Quest 2 OpenXR Android APK using Godot 4.6.3 + Gradle.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GODOT_DIR="${ROOT_DIR}/godot"
BUILD_DIR="${ROOT_DIR}/build"
APK_OUT="${BUILD_DIR}/breakwater-sup-vr-quest2.apk"

GODOT_VERSION="4.6.3-stable"
TEMPLATES_DIR="${HOME}/.local/share/godot/export_templates/4.6.3.stable"
OPENXR_VENDORS_VERSION="5.2.1-stable"

GODOT_BIN="${GODOT_BIN:-${HOME}/.local/godot/Godot_v${GODOT_VERSION}_linux.x86_64}"
ANDROID_SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android-sdk}}"
JAVA_SDK="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"
DEBUG_KEYSTORE="${HOME}/.android/debug.keystore"

echo "==> Breakwater SUP VR — Meta Quest 2 APK Builder"
echo "    Godot:       ${GODOT_BIN}"
echo "    Android SDK: ${ANDROID_SDK}"
echo "    Java SDK:    ${JAVA_SDK}"

if [[ ! -x "${GODOT_BIN}" ]]; then
  echo "ERROR: Godot binary not found at ${GODOT_BIN}. Set GODOT_BIN to Godot 4.6.3." >&2
  exit 1
fi

if [[ ! -f "${TEMPLATES_DIR}/android_source.zip" ]]; then
  echo "ERROR: Godot Android export templates missing at ${TEMPLATES_DIR}/android_source.zip" >&2
  exit 1
fi

# 1. Ensure Godot OpenXR Vendors addon is present
if [[ ! -f "${GODOT_DIR}/addons/godotopenxrvendors/plugin.gdextension" ]]; then
  echo "==> Downloading Godot OpenXR Vendors plugin (${OPENXR_VENDORS_VERSION})..."
  TMP_ZIP="$(mktemp /tmp/openxr_vendors_XXXXXX.zip)"
  TMP_DIR="$(mktemp -d /tmp/openxr_vendors_XXXXXX)"
  curl -fsSL "https://github.com/GodotVR/godot_openxr_vendors/releases/download/${OPENXR_VENDORS_VERSION}/godotopenxrvendorsaddon.zip" -o "${TMP_ZIP}"
  unzip -qo "${TMP_ZIP}" -d "${TMP_DIR}"
  mkdir -p "${GODOT_DIR}/addons"
  cp -r "${TMP_DIR}/asset/addons/godotopenxrvendors" "${GODOT_DIR}/addons/"
  rm -rf "${TMP_ZIP}" "${TMP_DIR}"
fi

# 2. Ensure Android Gradle build template is installed in godot/android/build
if [[ ! -f "${GODOT_DIR}/android/build/build.gradle" ]]; then
  echo "==> Installing Godot Android Gradle build template..."
  mkdir -p "${GODOT_DIR}/android/build"
  unzip -qo "${TEMPLATES_DIR}/android_source.zip" -d "${GODOT_DIR}/android/build"
  echo "4.6.3.stable" > "${GODOT_DIR}/android/.build_version"
fi

# 3. Ensure debug keystore exists for sideloading
if [[ ! -f "${DEBUG_KEYSTORE}" ]]; then
  echo "==> Generating Android debug keystore..."
  mkdir -p "$(dirname "${DEBUG_KEYSTORE}")"
  keytool -genkeypair -v \
    -keystore "${DEBUG_KEYSTORE}" \
    -storepass android \
    -alias androiddebugkey \
    -keypass android \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US"
fi

# 4. Write Godot 4.6 editor settings for headless Android SDK/JDK/keystore lookup
EDITOR_CFG_DIR="${HOME}/.config/godot"
EDITOR_CFG="${EDITOR_CFG_DIR}/editor_settings-4.6.tres"
mkdir -p "${EDITOR_CFG_DIR}"
if [[ ! -f "${EDITOR_CFG}" ]] || ! grep -q "export/android/android_sdk_path" "${EDITOR_CFG}"; then
  cat > "${EDITOR_CFG}" <<EOF
[gd_resource type="EditorSettings" format=3]

[resource]
export/android/android_sdk_path = "${ANDROID_SDK}"
export/android/java_sdk_path = "${JAVA_SDK}"
export/android/debug_keystore = "${DEBUG_KEYSTORE}"
export/android/debug_keystore_user = "androiddebugkey"
export/android/debug_keystore_pass = "android"
EOF
fi

mkdir -p "${BUILD_DIR}"

# 5. Export debug APK signed with debug keystore (ready for Quest 2 sideloading)
echo "==> Exporting Meta Quest 2 APK to ${APK_OUT}..."
export ANDROID_HOME="${ANDROID_SDK}"
export ANDROID_SDK_ROOT="${ANDROID_SDK}"
export JAVA_HOME="${JAVA_SDK}"

"${GODOT_BIN}" --headless --xr-mode off --path "${GODOT_DIR}" --export-debug "Meta Quest 2" "${APK_OUT}"

ls -lh "${APK_OUT}"
echo "==> Done! Sideload with: adb install -r ${APK_OUT} (or SideQuest / MQDH)"
