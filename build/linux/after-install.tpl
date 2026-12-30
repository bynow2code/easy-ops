#!/bin/bash

if type update-alternatives >/dev/null 2>&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "`readlink '/usr/bin/${executable}'`" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

# Check if user namespaces are supported by the kernel and working with a quick test:
if ! { [[ -L /proc/self/ns/user ]] && unshare --user true; }; then
    # Use SUID chrome-sandbox only on systems without user namespaces:
    chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
else
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# Install apparmor profile. (Ubuntu 24+)
# First check if the version of AppArmor running on the device supports our profile.
# This is in order to keep backwards compatibility with Ubuntu 22.04 which does not support abi/4.0.
# In that case, we just skip installing the profile since the app runs fine without it on 22.04.
#
# Those apparmor_parser flags are akin to performing a dry run of loading a profile.
# https://wiki.debian.org/AppArmor/HowToUse#Dumping_profiles
#
# Unfortunately, at the moment AppArmor doesn't have a good story for backwards compatibility.
# https://askubuntu.com/questions/1517272/writing-a-backwards-compatible-apparmor-profile
if apparmor_status --enabled > /dev/null 2>&1; then
  APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'
  APPARMOR_PROFILE_TARGET='/etc/apparmor.d/${executable}'
  if apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" > /dev/null 2>&1; then
    cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"

    # Updating the current AppArmor profile is not possible and probably not meaningful in a chroot'ed environment.
    # Use cases are for example environments where images for clients are maintained.
    # There, AppArmor might correctly be installed, but live updating makes no sense.
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      # Extra flags taken from dh_apparmor:
      # > By using '-W -T' we ensure that any abstraction updates are also pulled in.
      # https://wiki.debian.org/AppArmor/Contribute/FirstTimeProfileImport
      apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET"
    fi
  else
    echo "Skipping the installation of the AppArmor profile as this version of AppArmor does not seem to support the bundled profile"
  fi
fi

# BEGIN DESKTOP SHORTCUT (test marker: do not remove)
# Package managers only install the menu entry to /usr/share/applications; also drop a launcher
# on existing users' desktops. Never fail postinst: all steps are best-effort.
# Note: FpmTarget interpolates pure-letter braced macros and throws on unknown ones,
# so shell variables below always use $NAME without braces.
(
  DESKTOP_SRC='/usr/share/applications/scriptman.desktop'
  [ -f "$DESKTOP_SRC" ] || exit 0

  for HOME_DIR in /home/*; do
    [ -d "$HOME_DIR" ] || continue
    USER_NAME=$(basename "$HOME_DIR")
    id "$USER_NAME" >/dev/null 2>&1 || continue

    # Localized XDG desktop dir (e.g. ~/桌面) when xdg-user-dir is available for that user.
    DESKTOP_DIR=''
    if command -v xdg-user-dir >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1; then
      DESKTOP_DIR=$(runuser -u "$USER_NAME" -- env HOME="$HOME_DIR" xdg-user-dir DESKTOP 2>/dev/null || true)
    fi
    case "$DESKTOP_DIR" in
      "$HOME_DIR"/*) ;;
      *)
        if [ -d "$HOME_DIR/桌面" ] && [ ! -d "$HOME_DIR/Desktop" ]; then
          DESKTOP_DIR="$HOME_DIR/桌面"
        else
          DESKTOP_DIR="$HOME_DIR/Desktop"
        fi
        ;;
    esac

    # Do not create/chown the desktop dir as root: user-planted symlinks must never be followed.
    [ -d "$DESKTOP_DIR" ] || continue
    DESKTOP_DST="$DESKTOP_DIR/scriptman.desktop"
    # coreutils install unlinks an existing symlink before creating the file and setting mode/owner.
    install -m 0755 -o "$USER_NAME" -g "$(id -gn "$USER_NAME")" "$DESKTOP_SRC" "$DESKTOP_DST" 2>/dev/null || continue

    # GNOME Desktop Icons NG requires metadata::trusted on top of the executable bit.
    USER_UID=$(id -u "$USER_NAME" 2>/dev/null || true)
    if [ -n "$USER_UID" ] && [ -S "/run/user/$USER_UID/bus" ] && command -v gio >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1; then
      runuser -u "$USER_NAME" -- env DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$USER_UID/bus" gio set "$DESKTOP_DST" metadata::trusted true 2>/dev/null || true
    fi
  done
) || true
