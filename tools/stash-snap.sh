#!/usr/bin/env bash
# One picture of the Path of Exile 2 window, for reading a stash tab or the inventory.
#
# This is run by a key press and by nothing else: bind it to keys in the compositor's settings
# (the README shows how for Hyprland). Grinding Gear Games' rules for tools: "Reading from
# the screen or clipboard may only be performed once per manual key press", and only while the
# player knows what is done with it. So: one press, one picture, of the game's own window only,
# kept on this computer in the companion's data folder. No timer and no program may run this.
#
#   stash-snap.sh            take the picture now (for a key of its own; none is bound today)
#   stash-snap.sh --turned   the player pressed an arrow key in the game, which turns to the next
#                            stash tab: wait for the tab to draw, then take the picture, unless
#                            another arrow press came meanwhile (that press takes it instead). So
#                            flipping through the tabs photographs each tab rested on, with one
#                            picture for one press at most. Quiet: no notice on screen.
#   stash-snap.sh --hover    the player pressed Ctrl in the game while in a town (the key that moves
#                            an item between bag and stash, or sells it): take the picture a
#                            moment later (POE2_HOVER_WAIT seconds, 0.12 unless set), because the
#                            game opens an item's tooltip over a few frames and a press made on
#                            arriving at an item would otherwise catch it half open. One picture
#                            for one press.
#                            Only while the companion's in-town flag exists; pictures go to hover/
#                            with the pointer's place in the name. Quiet.
#   stash-snap.sh --check    say what it would do, and take no picture
set -uo pipefail
GAME_CLASS="steam_app_2694490" # Path of Exile 2 on Steam
dir="${POE2_COMPANION_DATA:-$HOME/.local/share/poe2-companion/data}/snaps"
say() { notify-send -a "Exile's Ledger" -t "${2:-2500}" "Stash snapshot" "$1" 2>/dev/null || true; }

# POE2_SNAP_DRY=1 is for testing the guards: it looks at no window and takes no picture (an empty
# file stands in for one). Use it only with POE2_COMPANION_DATA set to a scratch folder.
dry="${POE2_SNAP_DRY:-}"
[ -n "$dry" ] && say() { :; }
front() { if [ -n "$dry" ]; then echo '{"class":"'"$GAME_CLASS"'","at":[0,0],"size":[1,1]}'; else hyprctl activewindow -j 2>/dev/null; fi; }
take() { if [ -n "$dry" ]; then : > "$2"; else grim -g "$1" -t png "$2"; fi; }

win="$(front)" || { say "The desktop did not answer. No picture was taken."; exit 1; }
class="$(jq -r '.class // ""' <<<"$win")"
if [ "$class" != "$GAME_CLASS" ]; then
  [ "${1:-}" = "--check" ] && { echo "would not take a picture: the game is not the window in front (it is '${class}')"; exit 0; }
  say "Click into Path of Exile 2 first, then press the key again."
  exit 0
fi
read -r x y w h < <(jq -r '"\(.at[0]) \(.at[1]) \(.size[0]) \(.size[1])"' <<<"$win")
if [ "${1:-}" = "--check" ]; then echo "would take one picture of ${w}x${h} at ${x},${y} into ${dir}"; exit 0; fi

mkdir -p "$dir"
quiet=""
if [ "${1:-}" = "--hover" ]; then
  data="${POE2_COMPANION_DATA:-$HOME/.local/share/poe2-companion/data}"
  [ -e "$data/in-town" ] || exit 0
  hdir="$data/hover"
  mkdir -p "$hdir"
  # One press is one picture: a second run within 150 ms is the same press bouncing.
  exec 8>"$hdir/.lock"
  flock -n 8 || exit 0
  now="$(date +%s%N)"
  last="$(cat "$hdir/.last" 2>/dev/null || echo 0)"
  [ $(( (now - last) / 1000000 )) -ge 150 ] || exit 0
  printf '%s' "$now" > "$hdir/.last"
  part="$hdir/.part-$$.jpg"
  # A short wait, then the picture: long enough for the tooltip to finish opening when the press
  # came as the pointer arrived, short enough to be before the click that moves the item away.
  [ -n "$dry" ] || sleep "${POE2_HOVER_WAIT:-0.12}"
  if [ -n "$dry" ]; then : > "$part"; else grim -g "${x},${y} ${w}x${h}" -t jpeg -q 92 "$part" 2>"$hdir/last-error.txt" || { rm -f "$part"; exit 1; }; fi
  rm -f "$hdir/last-error.txt"
  if [ -n "$dry" ]; then px=0; py=0; else read -r px py < <(hyprctl cursorpos 2>/dev/null | tr -d ','); fi
  mv "$part" "$hdir/hover-$(date -u +%Y%m%dT%H%M%S)-$(date +%N | cut -c1-3)Z-x$(( ${px:-0} - x ))-y$(( ${py:-0} - y )).jpg"
  ls -1t "$hdir"/hover-*.jpg 2>/dev/null | tail -n +601 | while read -r old; do rm -f "$old"; done
  exit 0
fi
if [ "${1:-}" = "--turned" ]; then
  quiet=1
  say() { :; }
  # This press's mark. If a later press has left its own mark by the time the tab has drawn,
  # this one steps aside: the later press takes the picture of the tab the player stopped on.
  mark="$$.$(date +%s%N)"
  printf '%s' "$mark" > "$dir/.turn"
  sleep 0.45
  [ "$(cat "$dir/.turn" 2>/dev/null)" = "$mark" ] || exit 0
  # The game must still be in front after the wait.
  win="$(front)" || exit 0
  [ "$(jq -r '.class // ""' <<<"$win")" = "$GAME_CLASS" ] || exit 0
  read -r x y w h < <(jq -r '"\(.at[0]) \(.at[1]) \(.size[0]) \(.size[1])"' <<<"$win")
fi
# One press is one picture, even if the key bounces: a second run inside a second does nothing.
exec 9>"$dir/.lock"
flock -n 9 || exit 0
if [ -z "$quiet" ]; then
  newest="$(ls -1t "$dir"/snap-*.png 2>/dev/null | head -n 1)"
  if [ -n "$newest" ] && [ $(( $(date +%s) - $(stat -c %Y "$newest") )) -lt 1 ]; then exit 0; fi
fi

file="$dir/snap-$(date -u +%Y%m%dT%H%M%S)-$(date +%N | cut -c1-3)Z.png"
if take "${x},${y} ${w}x${h}" "$file.part" 2>"$dir/last-error.txt" && mv "$file.part" "$file"; then
  rm -f "$dir/last-error.txt"
  # Keep the newest 60 pictures.
  ls -1t "$dir"/snap-*.png 2>/dev/null | tail -n +61 | while read -r old; do rm -f "$old"; done
  say "Picture taken. Open the next tab and press again." 1800
else
  rm -f "$file.part"
  say "The picture could not be taken. The reason is in the snaps folder (last-error.txt)."
  exit 1
fi
