# LitheOS: logging in on the first console starts the desktop.
if [ -z "$DISPLAY" ] && [ "$(tty)" = "/dev/tty1" ]; then
  exec startx /usr/local/bin/lithe-session -- -nolisten tcp >"$HOME/.lithe-x.log" 2>&1
fi
[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
