#!/usr/bin/env python3
"""Get (or create) the Hermes Browser cookie-jar key from the OS secret service.

Invoked by hermes-lite: `cookie_key.py get` prints the hex key (exit 2 when none),
`cookie_key.py set` reads a hex key from stdin and stores it. The key is plain ASCII
(hex) because KWallet-backed secret services store secrets as text.
"""
import sys

import dbus

ATTRS = {"service": "hermes-lite", "username": "cookie-key"}
SERVICE = "org.freedesktop.secrets"
LABEL = "Hermes Browser cookie jar key"


def obj(path):
    return dbus.SessionBus().get_object(SERVICE, path)


def prompt_ok(prompt):
    if prompt and str(prompt) != "/":
        dbus.Interface(obj(str(prompt)), "org.freedesktop.Secret.Prompt").Prompt("")


def main():
    svc = obj("/org/freedesktop/secrets")
    iface = dbus.Interface(svc, "org.freedesktop.Secret.Service")
    _, session = iface.OpenSession("plain", dbus.String("", variant_level=1))
    session = str(session)

    if sys.argv[1] == "get":
        unlocked, locked = iface.SearchItems(ATTRS)
        items = list(unlocked) + list(locked)
        if not items:
            sys.exit(2)
        if locked:
            _, prompt = iface.Unlock(locked)
            prompt_ok(prompt)
        sec = dbus.Interface(obj(str(items[0])), "org.freedesktop.Secret.Item").GetSecret(session)
        value = sec[2]
        if not isinstance(value, str):
            value = bytes(bytearray(value)).decode("ascii", "replace")
        sys.stdout.write(value.strip())
        return

    key = sys.stdin.read().strip()
    cols = dbus.Interface(svc, "org.freedesktop.DBus.Properties").Get(
        "org.freedesktop.Secret.Service", "Collections")
    if not cols:
        sys.exit(3)
    props = dbus.Dictionary({
        "org.freedesktop.Secret.Item.Label": dbus.String(LABEL),
        "org.freedesktop.Secret.Item.Attributes": dbus.Dictionary(ATTRS, signature="ss"),
    }, signature="sv")
    secret = dbus.Struct((session, dbus.Array([], signature="y"),
                          dbus.Array(list(key.encode()), signature="y"), "text/plain"),
                         signature="oayays")
    coll = dbus.Interface(obj(str(cols[0])), "org.freedesktop.Secret.Collection")
    _, prompt = coll.CreateItem(props, secret, True)
    prompt_ok(prompt)


if __name__ == "__main__":
    main()
