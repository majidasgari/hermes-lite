import json, socket, time

port = int(open(r"C:\Users\TRBN\.cache\hermes-lite\preview.port").read().strip())


def call(method, params=None, timeout=60):
    s = socket.create_connection(("127.0.0.1", port), timeout=timeout)
    s.sendall((json.dumps({"method": method, "params": params or {}}) + "\n").encode())
    buf = b""
    while not buf.endswith(b"\n"):
        c = s.recv(65536)
        if not c:
            break
        buf += c
    s.close()
    return json.loads(buf)


print("tabs:", call("tabs"))
print("open:", call("open", {"url": "https://example.com", "new_tab": True}))
time.sleep(3)
r = call("read", {})
res = r.get("result", {})
print("read ok:", r.get("ok"), "title:", res.get("title"), "chars:", res.get("total_chars"))
r = call("screenshot", {})
res = r.get("result", {})
print("screenshot ok:", r.get("ok"), "size:", res.get("width"), res.get("height"), "png b64 len:", len(res.get("png", "")))
if r.get("ok"):
    import base64
    open(r"C:\Users\TRBN\AppData\Local\hermes\cache\scratch\shots\pv-shot.png", "wb").write(base64.b64decode(res["png"]))
r = call("script", {"code": "document.title + ' | ' + location.host"})
print("script:", r)
print("act scroll:", call("act", {"action": "scroll", "amount": 1}).get("ok"))
r = call("read", {})
print("close:", call("close", {}))
