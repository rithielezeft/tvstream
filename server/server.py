#!/usr/bin/env python3
"""Zeferius TV - servidor da Raspberry.

Serve o site (pasta site/) e a API de recarga de ZF com InfinitePay.
So usa a biblioteca padrao do Python 3 (nada para instalar).

Variaveis (arquivo /etc/tvzeferius.env, carregado pelo systemd):
  PORT                  porta local (padrao 7878)
  SUPABASE_URL          https://weefutaeycaisplowyzt.supabase.co
  SUPABASE_SERVICE_KEY  chave secreta do Supabase (nunca vai para o navegador)
  PUBLIC_URL            https://tv.zeferius.com.br
"""
import hashlib
import hmac
import json
import logging
import os
import re
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "site")
PORT = int(os.environ.get("PORT", "7878"))
SB_URL = os.environ.get("SUPABASE_URL", "https://weefutaeycaisplowyzt.supabase.co").rstrip("/")
SB_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
PUBLIC_URL = os.environ.get("PUBLIC_URL", "https://tv.zeferius.com.br").rstrip("/")
IP_API = os.environ.get("INFINITEPAY_API", "https://api.checkout.infinitepay.io").rstrip("/")
MP_API = os.environ.get("MERCADOPAGO_API", "https://api.mercadopago.com").rstrip("/")
_pub = urlsplit(PUBLIC_URL)
# auto_return e webhook do Mercado Pago so funcionam com endereco publico em HTTPS
PUBLIC_HTTPS = _pub.scheme == "https" and _pub.hostname not in ("localhost", "127.0.0.1", "0.0.0.0")
# Endereco secreto do painel de admin (gerado na instalacao; /admin.html nao existe para fora)
ADMIN_PATH = "/" + re.sub(r"[^a-z0-9-]", "", os.environ.get("ADMIN_PATH", "").lower()).strip("-")
if ADMIN_PATH == "/":
    ADMIN_PATH = ""
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
MAX_BODY = 64 * 1024

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", stream=sys.stdout)
log = logging.getLogger("tvzeferius")


class ApiError(Exception):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.code = code
        self.status = status


def http_json(method, url, body=None, headers=None, timeout=15):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"raw": raw[:300].decode("utf-8", "replace")}


def sb(method, path, body=None, extra=None):
    if not SB_KEY:
        raise ApiError("server_not_configured", 503)
    h = {"apikey": SB_KEY}
    if not SB_KEY.startswith("sb_"):          # chave antiga (JWT service_role)
        h["Authorization"] = "Bearer " + SB_KEY
    h.update(extra or {})
    status, data = http_json(method, SB_URL + path, body, h)
    if status >= 300:
        log.error("supabase %s %s -> %s %s", method, path, status, data)
        raise ApiError("database_error", 502)
    return data


def get_payment(pid):
    if not UUID_RE.match(pid or ""):
        raise ApiError("invalid_order")
    rows = sb("GET", "/rest/v1/payments?id=eq.%s&select=*" % pid)
    if not rows:
        raise ApiError("not_found", 404)
    return rows[0]


def get_settings():
    rows = sb("GET", "/rest/v1/settings?id=eq.1&select=infinitepay_handle,mp_access_token,mp_webhook_secret")
    return rows[0] if rows else {}


def mp_token():
    tok = (get_settings().get("mp_access_token") or "").strip()
    if not tok:
        raise ApiError("payment_not_configured", 503)
    return tok


def get_handle():
    handle = get_settings().get("infinitepay_handle") or ""
    handle = handle.strip().lstrip("$")
    if not handle:
        raise ApiError("payment_not_configured", 503)
    return handle


def create_checkout(pid, provider="infinitepay"):
    if provider not in ("infinitepay", "mercadopago"):
        raise ApiError("invalid_provider")
    p = get_payment(pid)
    if p["status"] != "pending":
        raise ApiError("already_paid" if p["status"] == "paid" else "invalid_status", 409)
    if p.get("checkout_url") and (p.get("provider") or "infinitepay") == provider:
        return p["checkout_url"]
    cents = int(round(float(p["amount"]) * 100))
    if p["kind"] == "credits":
        desc = "Zeferius TV - %d ZF" % p["credits"]
        back = PUBLIC_URL + "/revenda.html"
    else:
        desc = "Zeferius TV - assinatura anual"
        back = PUBLIC_URL + "/?mac=" + (p.get("mac") or "").replace(":", "")
    if provider == "mercadopago":
        url = mp_create_preference(p, desc, back)
    else:
        url = ip_create_link(p, desc, back, cents)
    sb("PATCH", "/rest/v1/payments?id=eq.%s" % p["id"], {"checkout_url": url, "provider": provider}, {"Prefer": "return=minimal"})
    log.info("checkout %s criado pedido=%s valor=%s", provider, p["id"], cents)
    return url


def ip_create_link(p, desc, back, cents):
    handle = get_handle()
    body = {
        "handle": handle,
        "order_nsu": p["id"],
        "redirect_url": back,
        "webhook_url": PUBLIC_URL + "/api/webhook/infinitepay",
        "items": [{"quantity": 1, "price": cents, "description": desc}],
    }
    status, data = http_json("POST", IP_API + "/links", body)
    url = None
    if isinstance(data, dict):
        url = data.get("url") or data.get("link") or data.get("checkout_url") or (data.get("data") or {}).get("url")
    if status >= 300 or not url:
        log.error("infinitepay links -> %s %s", status, data)
        raise ApiError("payment_provider_error", 502)
    return url


# ---------------------------------------------------------------- Mercado Pago (Checkout Pro)
def mp_create_preference(p, desc, back):
    body = {
        "items": [{"id": p["id"], "title": desc, "quantity": 1,
                   "unit_price": round(float(p["amount"]), 2), "currency_id": "BRL"}],
        "external_reference": p["id"],
        "back_urls": {"success": back, "failure": back, "pending": back},
        "statement_descriptor": "ZEFERIUSTV",
    }
    if PUBLIC_HTTPS:
        body["auto_return"] = "approved"
        body["notification_url"] = PUBLIC_URL + "/api/webhook/mercadopago"
    status, data = http_json("POST", MP_API + "/checkout/preferences", body, {
        "Authorization": "Bearer " + mp_token(), "X-Idempotency-Key": "pref-" + p["id"]})
    url = data.get("init_point") if isinstance(data, dict) else None   # nunca sandbox_init_point
    if status >= 300 or not url:
        log.error("mercadopago preferences -> %s %s", status, data)
        raise ApiError("payment_provider_error", 502)
    return url


def mp_confirm(payment_id):
    """Consulta o pagamento no Mercado Pago com o nosso token e credita se aprovado."""
    payment_id = str(payment_id or "")
    if not payment_id.isdigit():
        raise ApiError("missing_fields")
    status, pay = http_json("GET", MP_API + "/v1/payments/" + payment_id, None,
                            {"Authorization": "Bearer " + mp_token()})
    if status == 404:
        raise ApiError("not_found", 404)
    if status >= 300 or not isinstance(pay, dict):
        log.warning("mercadopago payment %s -> %s %s", payment_id, status, pay)
        raise ApiError("check_failed", 502)
    order = str(pay.get("external_reference") or "")
    get_payment(order)  # precisa ser um pedido nosso
    if pay.get("status") != "approved":
        return {"ok": False, "error": "not_paid", "status": pay.get("status")}
    if pay.get("currency_id") != "BRL":
        return {"ok": False, "error": "amount_mismatch"}
    cents = int(round(float(pay.get("transaction_amount") or 0) * 100))
    res = sb("POST", "/rest/v1/rpc/payment_confirm", {
        "p_id": order, "p_transaction": "mp:" + payment_id, "p_paid_cents": cents})
    log.info("mercadopago pagamento %s pedido=%s -> %s", payment_id, order, res)
    return res


def mp_signature_ok(headers, data_id):
    """Valida x-signature quando o admin configurou a assinatura secreta do webhook."""
    secret = (get_settings().get("mp_webhook_secret") or "").strip()
    if not secret:
        return True   # sem segredo: a seguranca vem da consulta ao pagamento com o nosso token
    parts = dict(x.split("=", 1) for x in (headers.get("x-signature") or "").replace(" ", "").split(",") if "=" in x)
    ts, v1 = parts.get("ts"), parts.get("v1")
    if not ts or not v1:
        return False
    manifest = ""
    if data_id:
        manifest += "id:%s;" % (data_id.lower() if not data_id.isdigit() else data_id)
    if headers.get("x-request-id"):
        manifest += "request-id:%s;" % headers.get("x-request-id")
    manifest += "ts:%s;" % ts
    expected = hmac.new(secret.encode(), manifest.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, v1)


def verify_and_confirm(order_nsu, transaction_nsu, slug):
    """Confere o pagamento direto na InfinitePay (o webhook nao tem assinatura) e credita."""
    if not (order_nsu and transaction_nsu and slug):
        raise ApiError("missing_fields")
    get_payment(order_nsu)  # valida o formato e se o pedido existe
    status, chk = http_json("POST", IP_API + "/payment_check", {
        "handle": get_handle(), "order_nsu": order_nsu,
        "transaction_nsu": transaction_nsu, "slug": slug,
    })
    if status >= 300 or not isinstance(chk, dict) or not chk.get("success"):
        log.warning("payment_check falhou pedido=%s -> %s %s", order_nsu, status, chk)
        raise ApiError("check_failed", 502)
    if not chk.get("paid"):
        return {"ok": False, "error": "not_paid"}
    res = sb("POST", "/rest/v1/rpc/payment_confirm", {
        "p_id": order_nsu, "p_transaction": str(transaction_nsu), "p_paid_cents": int(chk.get("amount") or 0),
    })
    log.info("pagamento pedido=%s -> %s", order_nsu, res)
    return res


class Handler(SimpleHTTPRequestHandler):
    server_version = "ZeferiusTV"
    sys_version = ""

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=SITE, **kw)

    def log_message(self, fmt, *args):
        log.info("%s %s", self.address_string(), fmt % args)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if self.path.endswith(".html") or self.path in ("/", ""):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, status, obj):
        raw = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            raise ApiError("invalid_body")
        try:
            data = json.loads(self.rfile.read(n))
        except ValueError:
            raise ApiError("invalid_body")
        if not isinstance(data, dict):
            raise ApiError("invalid_body")
        return data

    def route_static(self):
        """Painel de admin so no endereco secreto; o arquivo admin.html nunca e servido direto."""
        path = urlsplit(self.path).path
        if path.lower().rstrip("/") in ("/admin.html", "/admin"):
            return False
        if ADMIN_PATH and path.rstrip("/") == ADMIN_PATH:
            self.path = "/admin.html"
        return True

    def do_GET(self):
        if urlsplit(self.path).path == "/api/health":
            return self.send_json(200, {"ok": True, "configured": bool(SB_KEY)})
        if self.path.startswith("/api/"):
            return self.send_json(404, {"ok": False, "error": "not_found"})
        if ADMIN_PATH and urlsplit(self.path).path == ADMIN_PATH + "/":   # sem barra no fim (links relativos)
            self.send_response(301)
            self.send_header("Location", ADMIN_PATH)
            self.end_headers()
            return
        if "/." in self.path or not self.route_static():  # nada de arquivos ocultos nem admin.html direto
            return self.send_error(404)
        return super().do_GET()

    def do_HEAD(self):
        if "/." in self.path or self.path.startswith("/api/") or not self.route_static():
            return self.send_error(404)
        return super().do_HEAD()

    def read_json_optional(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        if n > MAX_BODY:
            raise ApiError("invalid_body")
        try:
            data = json.loads(self.rfile.read(n))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            if path == "/api/checkout":
                d = self.read_json()
                url = create_checkout(str(d.get("id", "")), str(d.get("provider") or "infinitepay"))
                return self.send_json(200, {"ok": True, "url": url})
            if path == "/api/confirm":  # volta do checkout
                d = self.read_json()
                if d.get("provider") == "mercadopago":
                    return self.send_json(200, mp_confirm(d.get("payment_id")))
                res = verify_and_confirm(d.get("order_nsu"), d.get("transaction_nsu"), d.get("slug"))
                return self.send_json(200, res)
            if path == "/api/webhook/mercadopago":
                q = parse_qs(urlsplit(self.path).query)
                d = self.read_json_optional()
                kind = (q.get("type") or q.get("topic") or [d.get("type") or d.get("topic") or ""])[0]
                data_id = str((q.get("data.id") or [((d.get("data") or {}).get("id")) or (q.get("id") or [""])[0]])[0] or "")
                if kind != "payment" or not data_id:
                    return self.send_json(200, {"ok": True, "ignored": kind or "empty"})
                if not mp_signature_ok({k.lower(): v for k, v in self.headers.items()}, data_id):
                    log.warning("webhook mercadopago com assinatura invalida id=%s", data_id)
                    return self.send_json(401, {"ok": False, "error": "invalid_signature"})
                try:
                    res = mp_confirm(data_id)
                except ApiError as e:
                    if e.code in ("not_found", "invalid_order", "missing_fields"):
                        return self.send_json(200, {"ok": False, "ignored": e.code})  # nao e nosso
                    raise
                return self.send_json(200, res)
            if path == "/api/webhook/infinitepay":
                d = self.read_json()
                try:
                    res = verify_and_confirm(d.get("order_nsu"), d.get("transaction_nsu"), d.get("invoice_slug"))
                except ApiError as e:
                    if e.code in ("not_found", "invalid_order"):
                        return self.send_json(200, {"ok": False, "ignored": e.code})  # nao e nosso: nao repetir
                    raise
                if res.get("ok") or res.get("error") == "not_paid":
                    return self.send_json(200, res)
                return self.send_json(400, res)
            return self.send_json(404, {"ok": False, "error": "not_found"})
        except ApiError as e:
            return self.send_json(e.status, {"ok": False, "error": e.code})
        except Exception:
            log.exception("erro em %s", self.path)
            return self.send_json(500, {"ok": False, "error": "server_error"})


def main():
    if not os.path.isdir(SITE):
        sys.exit("pasta site/ nao encontrada: " + SITE)
    if not SB_KEY:
        log.warning("SUPABASE_SERVICE_KEY vazio: o site funciona, mas a recarga de ZF fica desligada.")
    if SB_KEY and ADMIN_PATH:
        try:   # informa ao banco o endereco do painel (entregue so a quem e admin)
            sb("PATCH", "/rest/v1/settings?id=eq.1", {"admin_path": ADMIN_PATH}, {"Prefer": "return=minimal"})
        except Exception:
            log.warning("nao consegui gravar o endereco do painel no banco; tento de novo no proximo inicio")
    if not ADMIN_PATH:
        log.warning("ADMIN_PATH vazio: o painel de admin fica indisponivel")
    httpd = ThreadingHTTPServer((os.environ.get("BIND", "0.0.0.0"), PORT), Handler)
    log.info("Zeferius TV na porta %d (site: %s)", PORT, SITE)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
