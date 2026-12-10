import os
import re
import json
import time
import random
import hashlib
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import urllib.request
import urllib.parse

USER_AGENT = "NewGlobalFactsEraBot/7.0 (https://github.com; Dystofflinegamesappsstudio@gmail.com)"
API_URL = "https://en.wikipedia.org/w/api.php"

SEARCH_QUERIES = {
    "science": [
        "quantum mechanics physics", "chemical reaction element", "speed of light sound",
        "thermodynamics heat energy", "magnetism electricity", "nuclear fusion fission",
        "genetics dna mutation", "optics laser wavelength", "superconductor plasma",
        "periodic table metal", "gravity relativity", "crystal molecule atom",
        "acoustics frequency wave", "radioactive isotope", "bioluminescence chemistry",
        "absolute zero temperature", "electromagnetic spectrum", "catalyst enzyme"
    ],
    "history": [
        "ancient civilization empire", "archaeological discovery tomb", "historical invention",
        "ancient egypt pharaoh", "roman empire architecture", "industrial revolution",
        "ancient greece philosophy", "medieval castle kingdom", "world war secret",
        "silk road trade", "mesopotamia babylon", "maya aztec inca",
        "bronze age iron age", "ancient library manuscript", "maritime exploration",
        "renaissance discovery", "ancient olympics", "viking expedition"
    ],
    "geography": [
        "largest river world", "highest mountain peak", "deepest ocean trench",
        "largest desert earth", "volcanic island eruption", "waterfall height",
        "glacier ice sheet", "canyon gorge depth", "coral reef ecosystem",
        "tectonic plate earthquake", "archipelago islands", "peninsula strait",
        "geyser hot spring", "rainforest biodiversity", "underground cave system",
        "largest lake freshwater", "mountain range altitude", "antarctica arctic"
    ],
    "space_astronomy": [
        "planet solar system", "black hole gravity", "galaxy milky way",
        "exoplanet star system", "supernova neutron star", "nebula star formation",
        "moon orbit crater", "comet asteroid belt", "spacecraft nasa mission",
        "jupiter saturn rings", "mars atmosphere surface", "venus mercury temperature",
        "sun corona solar flare", "universe big bang", "telescope deep space",
        "constellation light years", "international space station", "dwarf planet pluto"
    ],
    "human_body": [
        "human brain neurons", "heart blood circulation", "immune system antibodies",
        "human skeleton bones", "digestive system stomach", "nervous system reflexes",
        "human eye vision", "ear hearing balance", "lungs oxygen respiration",
        "muscles human body", "sleep circadian rhythm", "skin largest organ",
        "human genetics chromosomes", "hormones endocrine", "memory hippocampus",
        "red blood cells", "taste buds smell", "human evolution anatomy"
    ],
    "animals": [
        "fastest animal speed", "deep sea creature", "whale ocean mammal",
        "shark predator ocean", "bird migration flight", "octopus intelligence",
        "insect colony bees", "reptile crocodile snake", "amphibian frog toxin",
        "cheetah lion predator", "elephant memory herd", "penguin antarctica",
        "dolphin echolocation", "bat nocturnal sonar", "spider silk web",
        "chameleon camouflage", "jellyfish immortal", "hibernation animal survival"
    ],
    "technology_ai": [
        "artificial intelligence neural", "supercomputer processor", "robotics automation",
        "history of computing", "satellite communication", "renewable solar energy",
        "nanotechnology material", "cryptography encryption", "electric vehicle battery",
        "biotechnology crispr", "internet fiber optic", "quantum computing",
        "3d printing manufacturing", "autonomous vehicle sensor", "space rocket propulsion",
        "virtual reality display", "semiconductor microchip", "machine learning algorithm"
    ],
    "nature_environment": [
        "tropical rainforest canopy", "climate atmosphere carbon", "volcano magma lava",
        "lightning thunder storm", "aurora borealis magnetic", "tsunami ocean wave",
        "hurricane cyclone wind", "ecosystem food chain", "endangered wildlife",
        "old growth forest", "desert adaptation survival", "polar ice cap",
        "bioluminescent ocean", "geothermal energy earth", "river delta wetland",
        "tornado wind speed", "ozone layer atmosphere", "permafrost tundra"
    ],
    "world_records": [
        "tallest building skyscraper", "longest bridge span", "largest dam hydroelectric",
        "deepest lake world", "oldest living tree", "largest island world",
        "longest river length", "highest waterfall drop", "largest cave chamber",
        "longest tunnel rail", "fastest train speed", "largest desert area",
        "heaviest animal earth", "smallest bird mammal", "hottest temperature recorded",
        "coldest place earth", "largest stadium structure", "deepest mine shaft"
    ],
    "general_knowledge": [
        "world heritage site", "ancient architecture wonder", "origin of language",
        "precious gemstone diamond", "musical instrument acoustics", "world currency history",
        "calendar leap year", "writing system alphabet", "lighthouse maritime",
        "famous museum artifact", "culinary spice history", "suspension bridge engineering",
        "olympic games record", "submarine deep ocean", "aviation first flight",
        "clock timekeeping precision", "glass manufacturing history", "paper invention"
    ]
}

CATEGORY_HOOKS = {
    "science": [
        "Amazing Science Truth", "Did You Know? • Science",
        "Fascinating Physics & Chemistry", "Surprising Scientific Fact",
        "How Nature Really Works"
    ],
    "history": [
        "Untold History Fact", "Did You Know? • History",
        "Incredible Past Discovery", "Surprising Historical Truth",
        "Flashback to Ancient Times"
    ],
    "geography": [
        "Amazing Earth Fact", "Did You Know? • Geography",
        "Incredible World Wonder", "Surprising Planet Fact",
        "Hidden Geography Secret"
    ],
    "space_astronomy": [
        "Mind-Blowing Space Fact", "Did You Know? • Universe",
        "Deep Space Discovery", "Surprising Cosmos Truth",
        "Beyond Our Planet"
    ],
    "human_body": [
        "Human Body Superpower", "Did You Know? • Your Body",
        "Amazing Biology Secret", "Surprising Health & Body Fact",
        "Inside the Human Body"
    ],
    "animals": [
        "Wild Animal Secret", "Did You Know? • Wildlife",
        "Incredible Creature Fact", "Surprising Animal Behavior",
        "Nature's Hidden Talent"
    ],
    "technology_ai": [
        "Future Tech & AI Fact", "Did You Know? • Technology",
        "Amazing Innovation Story", "Surprising Digital Truth",
        "Behind Modern Tech"
    ],
    "nature_environment": [
        "Mother Nature Secret", "Did You Know? • Nature",
        "Incredible Earth Phenomenon", "Surprising Climate & Forest Fact",
        "Wild Planet Wonder"
    ],
    "world_records": [
        "Unbelievable World Record", "Did You Know? • Extreme Fact",
        "Record-Breaking Wonder", "Surprising Global Extreme",
        "Biggest & Fastest on Earth"
    ],
    "general_knowledge": [
        "Smart General Knowledge", "Did You Know? • World Fact",
        "Surprising Everyday Truth", "Fascinating Global Trivia",
        "Quick Brain Booster"
    ]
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

CURIOSITY_MARKERS = (
    "largest", "smallest", "fastest", "slowest", "oldest", "youngest",
    "heaviest", "lightest", "deepest", "highest", "longest", "shortest",
    "brightest", "hottest", "coldest", "strongest", "loudest", "rarest",
    "only ", "first ", "never ", "without ", "more than", "less than",
    "up to ", "times ", "percent", "%", "million", "billion", "thousand",
    "planet", "star", "galaxy", "brain", "heart", "blood",
    "ocean", "earth", "sun", "moon", "water", "light", "sound", "heat",
    "energy", "atom", "cell", "dna", "gravity", "oxygen", "carbon",
    "survive", "produce", "contain", "reach", "travel", "generate", "emit"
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


def wiki_request(params):
    params["format"] = "json"
    query = urllib.parse.urlencode(params)
    req = urllib.request.Request(f"{API_URL}?{query}", headers={"User-Agent": USER_AGENT})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception:
            time.sleep(0.5 * (attempt + 1))
    return {}


def clean_sentence(raw_text):
    text = re.sub(r"\[[^\]]*\]", "", raw_text)
    text = re.sub(r"\([^)]*\/[^)]*\)", "", text)
    text = re.sub(r"\s+", " ", text).strip()

    if len(text) < 55 or len(text) > 200:
        return None
    if not text[0].isupper() or text[-1] not in ".!":
        return None
    if text.count("(") != text.count(")"):
        return None
    if any(ch in text for ch in ("{", "}", "|", "=", "\\", "http", "www.", ";", "–", "—")):
        return None
    if TAXONOMY_PAREN.search(text):
        return None
    if text.startswith(("Dr.", "Prof.", "Sir ", "Lord ", "NASA ", "Russian ", "American ", "British ")):
        return None

    lower = f" {text.lower()} "
    if any(bad in lower for bad in REJECT_PHRASES):
        return None
    if not any(marker in lower for marker in CURIOSITY_MARKERS):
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


def make_hook(sentence, cat_key, idx):
    num_match = re.search(
        r"\b(\d+(?:,\d+)*(?:\.\d+)?\s*(?:%|percent|million|billion|thousand|times|years|days|hours|kilometres|kilometers|miles|degrees))\b",
        sentence,
        re.IGNORECASE
    )
    if num_match:
        highlight = num_match.group(1).strip()
        return f"Did You Know? • {highlight[0].upper() + highlight[1:]}"

    hooks = CATEGORY_HOOKS.get(cat_key, CATEGORY_HOOKS["general_knowledge"])
    return hooks[idx % len(hooks)]


def fetch_search_page_ids(query_str, offset=0):
    data = wiki_request({
        "action": "query",
        "list": "search",
        "srsearch": query_str,
        "srnamespace": "0",
        "srlimit": "500",
        "sroffset": str(offset)
    })
    hits = data.get("query", {}).get("search", [])
    return [str(h["pageid"]) for h in hits if "pageid" in h]


def fetch_extracts_by_ids(page_ids):
    data = wiki_request({
        "action": "query",
        "pageids": "|".join(page_ids),
        "prop": "extracts",
        "exintro": "1",
        "explaintext": "1",
        "exsentences": "6",
        "exlimit": "20"
    })
    pages = data.get("query", {}).get("pages", {})
    return [p.get("extract", "") for p in pages.values() if p.get("extract")]


def collect_facts_fast(cat_key, target_count, seen_hashes, seen_pageids):
    queries = list(SEARCH_QUERIES[cat_key])
    for k, q_list in SEARCH_QUERIES.items():
        if k != cat_key:
            queries.extend(random.sample(q_list, min(6, len(q_list))))
    random.shuffle(queries)

    collected = []
    query_idx = 0
    offset = 0

    while len(collected) < target_count:
        search_tasks = []
        for _ in range(12):
            if query_idx >= len(queries):
                query_idx = 0
                offset += 500
                if offset > 9500:
                    offset = 0
                    random.shuffle(queries)
            search_tasks.append((queries[query_idx], offset))
            query_idx += 1

        new_ids = []
        with ThreadPoolExecutor(max_workers=12) as pool:
            futs = [pool.submit(fetch_search_page_ids, q, off) for q, off in search_tasks]
            for fut in as_completed(futs):
                for pid in fut.result():
                    if pid not in seen_pageids:
                        seen_pageids.add(pid)
                        new_ids.append(pid)

        if not new_ids:
            offset += 500
            if offset > 9500:
                offset = 0
            continue

        random.shuffle(new_ids)
        id_chunks = [new_ids[i:i + 20] for i in range(0, len(new_ids), 20)]

        with ThreadPoolExecutor(max_workers=25) as pool:
            futs = [pool.submit(fetch_extracts_by_ids, chunk) for chunk in id_chunks]
            for fut in as_completed(futs):
                if len(collected) >= target_count:
                    continue
                for ext in fut.result():
                    for sent in split_into_clean_sentences(ext):
                        h = hashlib.md5(sent.lower().encode("utf-8")).hexdigest()
                        if h not in seen_hashes:
                            seen_hashes.add(h)
                            collected.append(sent)
                            if len(collected) >= target_count:
                                break
                    if len(collected) >= target_count:
                        break

        print(f"[{cat_key}] {len(collected)} / {target_count} curiosity facts ready...")

    return collected[:target_count]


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
        return {
            "mode": "dict",
            "wrapper_key": wrapper_key,
            "meta": meta,
            "text_key": text_key,
            "title_key": title_key,
            "id_key": id_key,
            "id_is_str": id_is_str,
            "template_dict": template_dict
        }

    return {
        "mode": "string",
        "wrapper_key": wrapper_key,
        "meta": meta
    }


def format_and_save(path, sentences, schema, cat_key):
    if schema["mode"] == "string":
        formatted_items = sentences
    else:
        formatted_items = []
        for idx, sent in enumerate(sentences, start=1):
            obj = dict(schema["template_dict"])
            if schema["id_key"]:
                obj[schema["id_key"]] = str(idx) if schema["id_is_str"] else idx
            if schema["title_key"]:
                obj[schema["title_key"]] = make_hook(sent, cat_key, idx)
            obj[schema["text_key"]] = sent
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
    parser.add_argument("--override-count", type=int, default=0)
    args = parser.parse_args()

    json_files = []
    for root, _, files in os.walk(args.raw_dir):
        for fname in sorted(files):
            if fname.endswith(".json"):
                json_files.append(os.path.join(root, fname))

    if not json_files:
        raise RuntimeError(f"No JSON files found inside {args.raw_dir}/")

    num_files = len(json_files)
    base_count, remainder = divmod(1000000, num_files)

    seen_hashes = set()
    seen_pageids = set()
    total_replaced = 0

    for idx, fpath in enumerate(json_files):
        fname = os.path.basename(fpath)
        schema = inspect_existing_json(fpath)
        cat_key = detect_category_key(fname)
        target = (
            args.override_count
            if args.override_count > 0
            else (base_count + (1 if idx < remainder else 0))
        )

        print(f"Updating {fpath} ({idx + 1}/{num_files}) -> category={cat_key}, target={target}")
        clean_sentences = collect_facts_fast(cat_key, target, seen_hashes, seen_pageids)
        format_and_save(fpath, clean_sentences, schema, cat_key)
        total_replaced += len(clean_sentences)
        print(f"Saved {len(clean_sentences)} curiosity facts into {fpath}")

    print(f"ALL DONE! Total curiosity facts updated: {total_replaced}")


if __name__ == "__main__":
    main()
