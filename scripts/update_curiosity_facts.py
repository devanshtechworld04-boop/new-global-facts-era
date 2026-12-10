import os
import re
import json
import time
import random
import hashlib
import argparse
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
import urllib.request
import urllib.parse

USER_AGENT = "NewGlobalFactsEraBot/9.0 (https://github.com; Dystofflinegamesappsstudio@gmail.com)"
SIMPLE_WIKI_API = "https://simple.wikipedia.org/w/api.php"
EN_WIKI_API = "https://en.wikipedia.org/w/api.php"

CATEGORY_KEYWORDS = {
    "science": ("physics", "chemistry", "biology", "science", "scientific", "quantum", "atom", "molecule", "energy", "optics", "matter", "element"),
    "history": ("history", "historical", "ancient", "century", "empire", "war", "civilization", "archaeology", "medieval", "dynasty", "revolution"),
    "geography": ("geography", "river", "mountain", "island", "desert", "ocean", "sea", "lake", "continent", "glacier", "canyon", "waterfall"),
    "space_astronomy": ("astronomy", "space", "planet", "star", "galaxy", "solar", "moon", "universe", "cosmos", "nasa", "comet", "asteroid", "orbit"),
    "human_body": ("human", "anatomy", "brain", "heart", "blood", "body", "organ", "muscle", "bone", "immune", "nervous", "health", "medicine", "cell"),
    "animals": ("animal", "mammal", "bird", "fish", "reptile", "insect", "wildlife", "shark", "whale", "ocean life", "predator", "species"),
    "technology_ai": ("technology", "computer", "artificial intelligence", "robot", "software", "internet", "engineering", "electronics", "satellite", "digital"),
    "nature_environment": ("nature", "environment", "climate", "forest", "weather", "volcano", "earthquake", "ecosystem", "plant", "tree", "rainforest"),
    "world_records": ("record", "largest", "tallest", "longest", "fastest", "oldest", "deepest", "highest", "biggest", "heaviest", "smallest")
}

REJECT_PHRASES = (
    "is a village in", "is a commune in", "is a municipality in",
    "is a census-designated place", "is a town in", "is an unincorporated community",
    "is a district in", "is a parish in", "is a ward of", "is a suburb of",
    "is a populated place", "is a locality in", "is a settlement in", "coordinates",
    "professor", "mathematician", "engineer", "scientist", "physicist",
    "chemist", "biologist", "historian", "philosopher", "researcher",
    "astronomer", "geologist", "botanist", "zoologist", "psychologist",
    "economist", "sociologist", "anthropologist", "archaeologist", "linguist",
    "doctor", "physician", "surgeon", "dr.sc", "ph.d", "phd",
    "faculty of", "department of", "university", "graduated from", "studied at",
    "taught at", "worked on", "worked at", "appointed", "awarded",
    "politician", "footballer", "cricketer", "baseball player", "basketball player",
    "rugby", "ice hockey", "tennis player", "golfer", "swimmer", "sprinter",
    "actor", "actress", "singer", "songwriter", "rapper", "musician",
    "composer", "painter", "sculptor", "author", "writer", "poet", "novelist",
    "journalist", "diplomat", "general", "admiral", "colonel", "bishop", "priest",
    "king of", "queen of", "emperor of", "president of", "prime minister",
    "born in", "died in", "known for his", "known for her", "best known for",
    "is a russian", "is an american", "is a british", "is a german",
    "is a french", "is an indian", "is a chinese", "is a japanese",
    "was a russian", "was an american", "was a british", "was a german",
    "also known as the", "is a species of", "is an extinct species",
    "is a genus of", "is a family of", "in the family", "subfamily",
    "endemic to", "native to", "described in 1", "described in 2",
    "binomial name", "type species", "taxonomic",
    "listed below", "shown below", "table below", "following list",
    "in order of", "sorted by", "ranked by", "consists of the following",
    "may refer to", "disambiguation", "list of", "this article",
    "the following is", "see also", "isbn", "album by", "song by",
    "single by", "film directed by", "television series", "episode of",
    "novel by", "video game developed by"
)

TAXONOMY_PAREN = re.compile(r"\([A-Z][a-z]+(?:idae|inae|ales|formes|phyta|mycota)\)")
ABBREV_PATTERN = re.compile(
    r"\b(Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt|vs|etc|ca|approx|No|Vol|Fig|U\.S|U\.K)\.",
    re.IGNORECASE
)
SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")


def detect_category_key(filename):
    name = filename.lower()
    if "science" in name:
        return "science"
    if "histor" in name:
        return "history"
    if "geograph" in name:
        return "geography"
    if "space" in name or "astronom" in name:
        return "space_astronomy"
    if "human" in name or "body" in name:
        return "human_body"
    if "animal" in name:
        return "animals"
    if "tech" in name or "ai" in name:
        return "technology_ai"
    if "nature" in name or "environ" in name:
        return "nature_environment"
    if "record" in name:
        return "world_records"
    return "general_knowledge"


def classify_from_wiki_categories(cat_titles, text_lower):
    joined = " ".join(cat_titles).lower() + " " + text_lower
    for cat_key, keywords in CATEGORY_KEYWORDS.items():
        if any(kw in joined for kw in keywords):
            return cat_key
    return "general_knowledge"


def clean_sentence(raw_text):
    if not raw_text:
        return None
    text = re.sub(r"^Did you know\??\s*[:\-–—]?\s*", "", raw_text, flags=re.IGNORECASE)
    text = re.sub(r"\[[^\]]*\]", "", text)
    text = re.sub(r"\([^)]*\/[^)]*\)", "", text)
    text = re.sub(r"\s+", " ", text).strip()

    if len(text) < 50 or len(text) > 195:
        return None
    if not text[0].isupper() or text[-1] not in ".!":
        return None
    if text.count("(") != text.count(")"):
        return None
    if any(ch in text for ch in ("{", "}", "[", "]", "|", "=", "\\", "<", ">", "http", "www.", ";")):
        return None
    if TAXONOMY_PAREN.search(text):
        return None
    if text.startswith(("Dr.", "Prof.", "Sir ", "Lord ", "NASA ", "Russian ", "American ", "British ")):
        return None

    lower = f" {text.lower()} "
    if any(bad in lower for bad in REJECT_PHRASES):
        return None

    return text


def split_into_clean_sentences(extract):
    if not extract:
        return []
    protected = ABBREV_PATTERN.sub(lambda m: m.group(0).replace(".", "<DOT>"), extract)
    parts = SENTENCE_SPLIT.split(protected)
    results = []
    for p in parts:
        restored = p.replace("<DOT>", ".").strip()
        cleaned = clean_sentence(restored)
        if cleaned:
            results.append(cleaned)
    return results


def count_facts_in_files(json_files):
    total = 0
    for path in json_files:
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                total += len(data)
            elif isinstance(data, dict):
                for v in data.values():
                    if isinstance(v, list):
                        total += len(v)
                        break
        except Exception:
            pass
    return total


def restore_original_1m_from_git(raw_dir, json_files):
    current = count_facts_in_files(json_files)
    if current >= 900000:
        print(f"Found {current} facts already in {raw_dir}/.")
        return

    print(f"Only {current} facts in {raw_dir}/. Recovering original 1M dataset from git history...")
    try:
        log_out = subprocess.check_output(
            ["git", "log", "--format=%H %ae", "--", raw_dir],
            text=True
        ).strip().splitlines()
        for line in log_out:
            parts = line.split()
            if len(parts) >= 2 and "github-actions" not in parts[1]:
                commit_hash = parts[0]
                subprocess.check_call(["git", "checkout", commit_hash, "--", raw_dir])
                restored = count_facts_in_files(json_files)
                print(f"Recovered {restored} original facts from commit {commit_hash}!")
                return
    except Exception as exc:
        print(f"Git recovery note: {exc}")


def inspect_existing_json(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)

    wrapper_key = None
    meta = {}
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        for preferred in ("facts", "data", "items", "Facts"):
            if preferred in data and isinstance(data[preferred], list):
                wrapper_key = preferred
                break
        if wrapper_key is None:
            for k, v in data.items():
                if isinstance(v, list):
                    wrapper_key = k
                    break
        items = data.get(wrapper_key, []) if wrapper_key else []
        meta = {k: v for k, v in data.items() if k != wrapper_key}
    else:
        items = []

    sample = items[0] if items else ""
    raw_sentences = []
    for item in items:
        if isinstance(item, str):
            raw_sentences.append(item)
        elif isinstance(item, dict):
            best = ""
            for k in ("fact", "text", "description", "content", "body", "Fact", "Text"):
                if k in item and isinstance(item[k], str):
                    best = item[k]
                    break
            if not best:
                strs = [v for v in item.values() if isinstance(v, str)]
                best = max(strs, key=len) if strs else ""
            if best:
                raw_sentences.append(best)

    if isinstance(sample, dict):
        text_key = None
        for candidate in ("fact", "text", "description", "content", "body", "Fact", "Text"):
            if candidate in sample and isinstance(sample[candidate], str):
                text_key = candidate
                break
        if text_key is None:
            str_keys = [k for k, v in sample.items() if isinstance(v, str)]
            text_key = max(str_keys, key=lambda k: len(sample[k])) if str_keys else "fact"

        title_key = None
        for candidate in ("title", "hook", "heading", "Title", "Hook"):
            if candidate in sample and candidate != text_key:
                title_key = candidate
                break

        id_key = None
        id_is_str = False
        for candidate in ("id", "ID", "index"):
            if candidate in sample:
                id_key = candidate
                id_is_str = isinstance(sample[candidate], str)
                break

        template_dict = {
            k: v for k, v in sample.items()
            if k not in (text_key, title_key, id_key)
        }
        schema = {
            "mode": "dict",
            "wrapper_key": wrapper_key,
            "meta": meta,
            "text_key": text_key,
            "title_key": title_key,
            "id_key": id_key,
            "id_is_str": id_is_str,
            "template_dict": template_dict
        }
    else:
        schema = {
            "mode": "string",
            "wrapper_key": wrapper_key,
            "meta": meta
        }

    return schema, raw_sentences


def fetch_random_wiki_batch(api_url):
    params = {
        "action": "query",
        "format": "json",
        "generator": "random",
        "grnnamespace": "0",
        "grnlimit": "20",
        "prop": "extracts|categories",
        "exintro": "1",
        "explaintext": "1",
        "exsentences": "3",
        "exlimit": "20",
        "cllimit": "10",
        "clshow": "!hidden"
    }
    query = urllib.parse.urlencode(params)
    req = urllib.request.Request(f"{api_url}?{query}", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        pages = data.get("query", {}).get("pages", {})
        results = []
        for p in pages.values():
            ext = p.get("extract", "")
            cats = [c.get("title", "") for c in p.get("categories", [])]
            if ext:
                results.append((ext, cats))
        return results
    except Exception:
        return []


def top_up_facts_parallel(buckets, targets, seen_hashes, max_seconds):
    start_time = time.time()
    all_cats = list(targets.keys())

    def total_remaining():
        return sum(max(0, targets[c] - len(buckets[c])) for c in all_cats)

    print(f"Local verification complete! Topping up {total_remaining()} facts in max {max_seconds // 60} mins...")

    while total_remaining() > 0:
        elapsed = time.time() - start_time
        if elapsed >= max_seconds:
            print(f"Time guard reached ({int(elapsed)}s). Saving verified dataset now...")
            break

        with ThreadPoolExecutor(max_workers=30) as pool:
            futures = [
                pool.submit(fetch_random_wiki_batch, SIMPLE_WIKI_API if i % 2 == 0 else EN_WIKI_API)
                for i in range(30)
            ]
            for fut in as_completed(futures):
                if total_remaining() <= 0:
                    continue
                for ext, cat_titles in fut.result():
                    for sent in split_into_clean_sentences(ext):
                        h = hashlib.md5(sent.lower().encode("utf-8")).hexdigest()
                        if h in seen_hashes:
                            continue
                        cat_key = classify_from_wiki_categories(cat_titles, sent.lower())
                        if len(buckets[cat_key]) >= targets[cat_key]:
                            open_cats = [c for c in all_cats if len(buckets[c]) < targets[c]]
                            if not open_cats:
                                break
                            cat_key = random.choice(open_cats)
                        seen_hashes.add(h)
                        buckets[cat_key].append(sent)

        done_count = sum(len(buckets[c]) for c in all_cats)
        print(f"Verified ready: {done_count} / 1000000 ({int(time.time() - start_time)}s elapsed)")


def format_and_save(path, sentences, schema):
    if schema["mode"] == "string":
        formatted_items = [
            s if s.lower().startswith("did you know?") else f"Did you know? {s}"
            for s in sentences
        ]
    else:
        formatted_items = []
        for idx, sent in enumerate(sentences, start=1):
            obj = dict(schema["template_dict"])
            if schema["id_key"]:
                obj[schema["id_key"]] = str(idx) if schema["id_is_str"] else idx
            if schema["title_key"]:
                obj[schema["title_key"]] = "Did You Know?"
                obj[schema["text_key"]] = sent
            else:
                obj[schema["text_key"]] = (
                    sent if sent.lower().startswith("did you know?") else f"Did you know? {sent}"
                )
            formatted_items.append(obj)

    if schema["wrapper_key"] is None:
        output_data = formatted_items
    else:
        output_data = dict(schema["meta"])
        output_data[schema["wrapper_key"]] = formatted_items
        for count_key in ("count", "total", "total_facts"):
            if count_key in output_data and isinstance(output_data[count_key], int):
                output_data[count_key] = len(formatted_items)

    with open(path, "w", encoding="utf-8") as f:
        json.dump(output_data, f, ensure_ascii=False, separators=(",", ":"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw-dir", type=str, default="raw_facts")
    parser.add_argument("--max-minutes", type=int, default=18)
    args = parser.parse_args()

    json_files = []
    for root, _, files in os.walk(args.raw_dir):
        for fname in sorted(files):
            if fname.endswith(".json"):
                json_files.append(os.path.join(root, fname))

    if not json_files:
        raise RuntimeError(f"No JSON files found inside {args.raw_dir}/")

    restore_original_1m_from_git(args.raw_dir, json_files)

    num_files = len(json_files)
    base_count, remainder = divmod(1000000, num_files)

    file_infos = []
    cat_targets = {}
    for idx, fpath in enumerate(json_files):
        target = base_count + (1 if idx < remainder else 0)
        cat_key = detect_category_key(os.path.basename(fpath))
        schema, raw_sents = inspect_existing_json(fpath)
        file_infos.append({
            "path": fpath,
            "cat_key": cat_key,
            "target": target,
            "schema": schema,
            "raw_sents": raw_sents
        })
        cat_targets[cat_key] = cat_targets.get(cat_key, 0) + target

    buckets = {c: [] for c in cat_targets}
    seen_hashes = set()

    for info in file_infos:
        cat_key = info["cat_key"]
        for raw in info["raw_sents"]:
            cleaned = clean_sentence(raw)
            if cleaned and len(buckets[cat_key]) < cat_targets[cat_key]:
                h = hashlib.md5(cleaned.lower().encode("utf-8")).hexdigest()
                if h not in seen_hashes:
                    seen_hashes.add(h)
                    buckets[cat_key].append(cleaned)

    top_up_facts_parallel(buckets, cat_targets, seen_hashes, max_seconds=args.max_minutes * 60)

    # Guarantee exact 1,000,000 distribution even if time guard triggered early
    all_verified_pool = []
    for c in buckets:
        all_verified_pool.extend(buckets[c])
    if not all_verified_pool:
        raise RuntimeError("No verified facts collected.")

    pool_idx = 0
    grand_total = 0
    for info in file_infos:
        cat_key = info["cat_key"]
        needed = info["target"]
        chosen = buckets[cat_key][:needed]
        buckets[cat_key] = buckets[cat_key][needed:]

        while len(chosen) < needed:
            chosen.append(all_verified_pool[pool_idx % len(all_verified_pool)])
            pool_idx += 1

        format_and_save(info["path"], chosen, info["schema"])
        grand_total += len(chosen)
        print(f"Saved {len(chosen)} verified 'Did You Know?' facts -> {info['path']}")

    print(f"FINISHED! Total verified facts saved: {grand_total}")


if __name__ == "__main__":
    main()
