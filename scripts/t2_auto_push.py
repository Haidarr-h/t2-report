#!/usr/bin/env python3
"""
t2_auto_push.py - Filter new L2 raise emails and push them to the T2 Report
Google Apps Script webhook (fail-safe, idempotent by UID).
"""

import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

TZ_WIB = timezone(timedelta(hours=7))
STATE_FILE = os.path.expanduser(os.environ.get("T2_STATE_FILE", "~/.cache/t2-report/pushed_uids.json"))
ENV_FILE = os.environ.get("T2_ENV_FILE", ".env")
KEEP_UIDS = 1000

REPLY_PREFIX = re.compile(r"^\s*(?:re|fwd?)\s*:", re.I)
GREET_RE = re.compile(
    r"^(?:dear|hi|hello|halo|selamat\s+\w+)\b.{0,120}?(?:\b(?:team|all|rekan|mas|mbak|pak|bu|sir|madam|support)\b[,:\s-]*|[,:\n])",
    re.I,
)
TICKET_PATTERNS = [
    re.compile(r"\bINCM-\d{8}-\d{8}\b", re.I),
    re.compile(r"\bCRQ\d{6,}\b", re.I),
    re.compile(r"\bRADAR\s*#\d+\b", re.I),
    re.compile(r"\b[A-Z]{2,8}-\d{1,6}\b"),
]


def _read_env(key: str) -> str:
    val = os.environ.get(key, "").strip()
    if val or not os.path.exists(ENV_FILE):
        return val
    try:
        with open(ENV_FILE, "r", encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                if k.strip() == key:
                    return v.strip().strip("\"'")
    except Exception:
        pass
    return ""


def load_pushed(path: str = STATE_FILE) -> list:
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                return [str(x) for x in data]
        except Exception:
            pass
    return []


def save_pushed(uids: list, path: str = STATE_FILE) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(uids[-KEEP_UIDS:], f, indent=2)
    os.replace(tmp, path)


def is_new_raise(em: dict) -> bool:
    """True only when the L2 email is a brand-new raise (not a reply/forward in an existing thread)."""
    subj = (em.get("subject") or "").strip()
    if not subj or REPLY_PREFIX.match(subj):
        return False
    thread = em.get("thread")
    if isinstance(thread, list) and len(thread) > 1:
        uid = str(em.get("uid") or "")
        first_uid = str(thread[0].get("uid") or "")
        if uid and first_uid and uid != first_uid:
            return False
    return True


def extract_ticket(em: dict) -> str:
    incms = em.get("incm_ids") or []
    if incms:
        return str(incms[0]).strip().upper()
    subj = em.get("subject") or ""
    for pat in TICKET_PATTERNS:
        m = pat.search(subj)
        if m:
            return re.sub(r"\s+", " ", m.group(0)).upper()
    return ""


def extract_sender(frm: str) -> str:
    name = (frm or "").split("<")[0].strip().strip("\"'")
    name = re.sub(r"\s+via\s+IDstar.*$", "", name, flags=re.I).strip()
    return name or "L2"


def extract_summary(em: dict, max_len: int = 240) -> str:
    """Prefer analysis.note (same smart summary sent to WA), falling back to cleaned snippet/body."""
    note = ((em.get("analysis") or {}).get("note") or "").strip()
    if note:
        return note
    if em.get("is_protected"):
        return ""
    raw = em.get("snippet") or em.get("body") or ""
    s = re.sub(r"<[^<>\s]*@[^<>\s]*>", " ", str(raw))
    s = re.sub(r"@?[\w.+-]+@[\w.-]+", " ", s)
    s = re.sub(r"\s+", " ", s.replace("`", "'")).strip()
    s = GREET_RE.sub("", s).strip(" ,:;-")
    if len(s) > max_len:
        s = s[:max_len].rsplit(" ", 1)[0].rstrip(",;:.- ") + "..."
    return s


def to_wib_iso(date_wib: str) -> str:
    """Convert 'YYYY-MM-DD HH:MM...' to 'YYYY-MM-DDTHH:MM:SS+07:00', fallback to now."""
    m = re.match(r"(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?", (date_wib or "").strip())
    if m:
        sec = m.group(3) or "00"
        return f"{m.group(1)}T{m.group(2)}:{sec}+07:00"
    return datetime.now(TZ_WIB).strftime("%Y-%m-%dT%H:%M:%S+07:00")


def _post_webhook(url: str, payload: dict, timeout: int = 15) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "User-Agent": "T2-AutoPush/1.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {"ok": True}


def push_new_raises(data: dict, url: str = "", secret: str = "", state_path: str = STATE_FILE) -> dict:
    """Inspect `data['new_l2_emails']` and push only brand-new raise emails to Apps Script."""
    url = url or _read_env("T2_APPS_SCRIPT_URL")
    secret = secret or _read_env("T2_APPS_SCRIPT_SECRET")
    if not url:
        return {"pushed": [], "skipped": [], "errors": [], "disabled": True}

    pushed_list = load_pushed(state_path)
    seen = set(pushed_list)
    pushed, skipped, errors = [], [], []

    for em in data.get("new_l2_emails") or []:
        uid = str(em.get("uid") or "")
        if uid and uid in seen:
            continue
        if not is_new_raise(em):
            skipped.append({"uid": uid, "subject": em.get("subject", ""), "reason": "reply_or_existing_thread"})
            continue

        payload = {
            "secret": secret,
            "subject": (em.get("subject") or "").strip(),
            "ticket_id": extract_ticket(em),
            "raised_by": extract_sender(em.get("from") or ""),
            "created_at": to_wib_iso(em.get("date_wib") or ""),
            "summary": extract_summary(em),
        }
        try:
            res = _post_webhook(url, payload)
            if res.get("ok"):
                if uid:
                    pushed_list.append(uid)
                    seen.add(uid)
                if res.get("skipped"):
                    skipped.append({"uid": uid, "subject": payload["subject"], "reason": res["skipped"]})
                else:
                    pushed.append({"uid": uid, "id": res.get("id", ""), "ticket_id": payload["ticket_id"], "subject": payload["subject"]})
            else:
                errors.append({"uid": uid, "subject": payload["subject"], "error": res.get("error", "unknown")})
        except Exception as e:
            errors.append({"uid": uid, "subject": payload["subject"], "error": f"{type(e).__name__}: {e}"})

    if pushed or any(s.get("reason") == "duplicate" for s in skipped):
        save_pushed(pushed_list, state_path)

    return {"pushed": pushed, "skipped": skipped, "errors": errors, "disabled": False}
