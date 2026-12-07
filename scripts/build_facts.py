import os
import json
import zipfile
import re
import math
import random

RAW_DIR = "raw_facts"
OUT_DIR = "www/data"
CHUNK_SIZE = 2500

os.makedirs(OUT_DIR, exist_ok=True)

def clean_category_name(raw_filename):
    base = os.path.splitext(os.path.basename(raw_filename))[0]
    # science_1, science_part2 వంటి వాటిని ఒకే Science category గా కలుపుతుంది
    base = re.sub(r'([_\-\s]+(part|vol|v)?\d+)$', '', base, flags=re.IGNORECASE)
    return base.replace("_", " ").replace("-", " ").strip().title() or "General Facts"

def slugify(name):
    return re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_') or "general"

def extract_fact(item):
    if isinstance(item, str):
        t = item.strip()
        return {"t": "", "f": t} if t else None
    if isinstance(item, dict):
        title = str(item.get("title") or item.get("heading") or item.get("sub_category") or "").strip()
        fact = str(
            item.get("fact") or item.get("text") or item.get("description")
            or item.get("content") or item.get("body") or item.get("quote") or ""
        ).strip()
        if not fact and title:
            fact, title = title, ""
        return {"t": title, "f": fact} if fact else None
    return None

def parse_json_bytes(raw_bytes):
    text = raw_bytes.decode("utf-8", errors="ignore").strip()
    if not text:
        return []
    data = json.loads(text)
    if isinstance(data, dict):
        for key in ["facts", "data", "items", "records", "list"]:
            if key in data and isinstance(data[key], list):
                data = data[key]
                break
    if not isinstance(data, list):
        return []
    cleaned = []
    for entry in data:
        parsed = extract_fact(entry)
        if parsed:
            cleaned.append(parsed)
    return cleaned

category_buckets = {}
seen_per_cat = {}

def add_items(cat_name, items):
    bucket = category_buckets.setdefault(cat_name, [])
    seen = seen_per_cat.setdefault(cat_name, set())
    for it in items:
        if it["f"] not in seen:
            seen.add(it["f"])
            bucket.append(it)

if os.path.exists(RAW_DIR):
    for root, _, files in os.walk(RAW_DIR):
        for fname in sorted(files):
            fpath = os.path.join(root, fname)
            if fname.lower().endswith(".json"):
                cat = clean_category_name(fname)
                with open(fpath, "rb") as f:
                    add_items(cat, parse_json_bytes(f.read()))
            elif fname.lower().endswith(".zip"):
                with zipfile.ZipFile(fpath, "r") as zf:
                    for zname in sorted(zf.namelist()):
                        if zname.lower().endswith(".json") and not zname.startswith("__MACOSX"):
                            cat = clean_category_name(zname)
                            add_items(cat, parse_json_bytes(zf.read(zname)))

if not category_buckets:
    add_items("World Wonders", [
        {"t": "Venus Day", "f": "A single day on Venus is longer than an entire year on Venus."},
        {"t": "Deep Oceans", "f": "More than 80% of Earth's oceans remain unmapped and unexplored."},
        {"t": "Eternal Honey", "f": "3,000-year-old honey found in ancient Egyptian tombs is still completely edible."}
    ])

manifest = {
    "appName": "New Global Facts Era",
    "totalFacts": 0,
    "chunkSize": CHUNK_SIZE,
    "categories": []
}

daily_pool = []
random.seed(42)

for cat_name, items in sorted(category_buckets.items()):
    if not items:
        continue
    slug = slugify(cat_name)
    cat_dir = os.path.join(OUT_DIR, slug)
    os.makedirs(cat_dir, exist_ok=True)

    total = len(items)
    num_chunks = math.ceil(total / CHUNK_SIZE)

    for idx in range(num_chunks):
        chunk_items = items[idx * CHUNK_SIZE : (idx + 1) * CHUNK_SIZE]
        with open(os.path.join(cat_dir, f"chunk_{idx + 1}.json"), "w", encoding="utf-8") as cf:
            json.dump(chunk_items, cf, ensure_ascii=False, separators=(",", ":"))

    for s in random.sample(items, min(150, total)):
        daily_pool.append({"c": cat_name, "t": s["t"], "f": s["f"]})

    manifest["totalFacts"] += total
    manifest["categories"].append({
        "id": slug,
        "name": cat_name,
        "count": total,
        "chunks": num_chunks
    })
    print(f"[OK] {cat_name}: {total} facts -> {num_chunks} chunks")

random.shuffle(daily_pool)
with open(os.path.join(OUT_DIR, "daily_pool.json"), "w", encoding="utf-8") as df:
    json.dump(daily_pool[:1500], df, ensure_ascii=False, separators=(",", ":"))

with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as mf:
    json.dump(manifest, mf, ensure_ascii=False, indent=2)

print(f"SUCCESS! Total Indexed: {manifest['totalFacts']} facts.")
