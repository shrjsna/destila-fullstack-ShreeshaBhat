import argparse
from datetime import datetime, timedelta, timezone
import json
import os
import re

IST = timezone(timedelta(hours=5, minutes=30))


def fmt_ts(ts: str) -> str:
    if not ts:
        return ""
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(IST)
        return f" ({dt.strftime('%Y-%m-%d %H:%M IST')})"
    except ValueError:
        return f" ({ts})"

LOG_DIR = r"C:\Users\shree\.gemini\antigravity\brain\b6686b88-ea79-48e7-80f2-eab7387e8225\.system_generated\logs"
FULL_LOG = os.path.join(LOG_DIR, "transcript_full.jsonl")
COMPACT_LOG = os.path.join(LOG_DIR, "transcript.jsonl")
OUT_DIR = r"C:\Games\Destila_FullStack_Takehome\Destila_FullStack_Takehome\submission_template\05_ai_transcripts"

MAX_DIGEST_CHARS = 260
MAX_DIGEST_LINES = 4


def extract_user_text(raw: str) -> str:
    m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", raw, flags=re.S)
    if m:
        return m.group(1).strip()
    cleaned = re.sub(r"<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>", "", raw, flags=re.S)
    cleaned = re.sub(r"<USER_SETTINGS_CHANGE>.*?</USER_SETTINGS_CHANGE>", "", cleaned, flags=re.S)
    return cleaned.strip()


def clip_for_digest(text: str) -> str:
    lines = [ln for ln in text.splitlines() if ln.strip() != ""]
    clipped = False
    if len(lines) > MAX_DIGEST_LINES:
        lines = lines[:MAX_DIGEST_LINES]
        clipped = True
    out = "\n".join(lines)
    if len(out) > MAX_DIGEST_CHARS:
        out = out[:MAX_DIGEST_CHARS].rstrip()
        clipped = True
    if clipped:
        omitted = max(0, len(text) - len(out))
        out += f"\n\n*(... {omitted:,} chars omitted — see `antigravity_chat_transcript_full.md`)*"
    return out


def main():
    parser = argparse.ArgumentParser(description="Export Antigravity conversation transcript.")
    parser.add_argument(
        "--until",
        default=None,
        help="Optional UTC ISO cutoff, e.g. 2026-12-20T17:10:00Z (defaults to stopping right before 'export the chat').",
    )
    args = parser.parse_args()

    src = FULL_LOG if os.path.exists(FULL_LOG) else COMPACT_LOG
    if not os.path.exists(src):
        raise FileNotFoundError(f"Transcript not found at {FULL_LOG} or {COMPACT_LOG}")

    os.makedirs(OUT_DIR, exist_ok=True)
    for old_name in ("antigravity_transcript_raw.jsonl", "antigravity_chat_transcript.md"):
        old_p = os.path.join(OUT_DIR, old_name)
        if os.path.exists(old_p):
            os.remove(old_p)

    full_lines = ["# AI Chat Transcript (Full Export)", "", "---", ""]
    digest_lines = [
        "# AI Chat Transcript (Compact Digest)",
        "",
        "> Compact skim view of the exact conversation. Long messages are clipped transparently; see `antigravity_chat_transcript_full.md` for full text.",
        "",
        "---",
        "",
    ]

    turn = 0
    with open(src, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            ts = rec.get("created_at", "")
            if args.until and ts and ts >= args.until:
                break

            rtype = rec.get("type")
            if rtype == "USER_INPUT":
                text = extract_user_text(rec.get("content", ""))
                if not args.until and text.lower().startswith("export the chat"):
                    break
                turn += 1
                tlabel = fmt_ts(ts)
                full_lines.extend([f"## Turn {turn} — User{tlabel}", "", text, ""])
                digest_lines.extend([f"## Turn {turn} — User{tlabel}", "", clip_for_digest(text), ""])

            elif rtype == "PLANNER_RESPONSE":
                content = (rec.get("content") or "").strip()
                if content:
                    tlabel = fmt_ts(ts)
                    full_lines.extend([f"## Assistant{tlabel}", "", content, "", "---", ""])
                    digest_lines.extend([f"## Assistant{tlabel}", "", clip_for_digest(content), "", "---", ""])

    full_dest = os.path.join(OUT_DIR, "antigravity_chat_transcript_full.md")
    digest_dest = os.path.join(OUT_DIR, "antigravity_chat_digest.md")

    with open(full_dest, "w", encoding="utf-8") as out:
        out.write("\n".join(full_lines))
    with open(digest_dest, "w", encoding="utf-8") as out:
        out.write("\n".join(digest_lines))

    print(f"Exported {turn} turns:")
    print(f"  Full:   {full_dest} ({os.path.getsize(full_dest):,} bytes)")
    print(f"  Digest: {digest_dest} ({os.path.getsize(digest_dest):,} bytes)")


if __name__ == "__main__":
    main()
