import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from bson import ObjectId

from chatbot.normalization import (
    extract_age_and_range,
    extract_height,
)

CHATBOT_DIR = Path(__file__).resolve().parent
OCCASIONS_SYNONYMS_PATH = CHATBOT_DIR / "occasions_synonyms.json"
BROKEN_IMAGES_PATH = CHATBOT_DIR / "broken_images_exclude.json"
EXCLUSIONS_PATH = CHATBOT_DIR / "chatbot_exclusions.json"

ACTIVE_QA_STATUSES = ("ACTIVE", "active")

COLOR_MAP = {
    "đỏ": ["đỏ", "red", "đô", "huyết dụ"],
    "trắng": ["trắng", "white", "trắng tinh", "trắng kem", "kem"],
    "đen": ["đen", "black", "đen tuyền"],
    "hồng": ["hồng", "pink", "hồng phấn", "hồng baby", "hồng pastel"],
    "xanh": ["xanh", "blue", "green", "xanh dương", "xanh lá", "xanh ngọc", "navy", "xanh mint"],
    "vàng": ["vàng", "gold", "yellow", "be", "đồng"],
    "tím": ["tím", "purple", "tím huế"],
}

MATERIAL_KEYWORDS = [
    "lụa", "tơ tằm", "gấm", "nhung", "tơ nhung", "voan", "ren", "linen", "cotton",
]

SIZE_KEYWORDS = ["XXL", "XL", "XS", "S", "M", "L"]


def is_v2_enabled() -> bool:
    return os.getenv("TAGO_CHATBOT_V2", "false").strip().lower() in ("1", "true", "yes", "on")


def strip_markdown(text: str) -> str:
    if not text:
        return ""
    cleaned = text
    # Remove fenced code markers while keeping content
    cleaned = re.sub(r"```[a-zA-Z0-9_-]*\n?", "", cleaned)
    cleaned = cleaned.replace("```", "")
    # Remove markdown links [label](url) -> label (url)
    cleaned = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", cleaned)
    # Bold / italic / inline code / headings
    cleaned = re.sub(r"\*\*(.+?)\*\*", r"\1", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"__(.+?)__", r"\1", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"(?<!\w)\*([^\n*]+?)\*(?!\w)", r"\1", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", cleaned)
    cleaned = cleaned.replace("**", "").replace("__", "")
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def load_occasions_synonyms() -> Dict[str, List[str]]:
    if OCCASIONS_SYNONYMS_PATH.exists():
        return json.loads(OCCASIONS_SYNONYMS_PATH.read_text(encoding="utf-8"))
    return {}


def load_broken_images_exclude() -> Dict[str, str]:
    if BROKEN_IMAGES_PATH.exists():
        return json.loads(BROKEN_IMAGES_PATH.read_text(encoding="utf-8"))
    return {}


def load_exclusions() -> Dict[str, set]:
    if EXCLUSIONS_PATH.exists():
        try:
            data = json.loads(EXCLUSIONS_PATH.read_text(encoding="utf-8"))
            return {
                "provider_ids": set(str(x) for x in (data.get("excluded_provider_ids") or [])),
                "product_ids": set(str(x) for x in (data.get("excluded_product_ids") or [])),
            }
        except Exception:
            pass
    return {"provider_ids": set(), "product_ids": set()}


def extract_gender_strict(text: str) -> str:
    """Only detect gender when user explicitly states it, using word boundaries."""
    t = (text or "").lower()
    male_patterns = [
        r"\bnam\b", r"\bnam giới\b", r"\bcon trai\b", r"\bđàn ông\b", r"\bphái mạnh\b",
        r"\bchú rể\b", r"\bphù rể\b", r"\bbé trai\b", r"\bông nội\b", r"\bông ngoại\b",
        r"\bbố\b", r"\bcha\b", r"\bchú ruột\b", r"\bbác trai\b", r"\báo dài nam\b",
    ]
    female_patterns = [
        r"\bnữ\b", r"\bnữ giới\b", r"\bcon gái\b", r"\bphụ nữ\b", r"\bphái đẹp\b",
        r"\bcô dâu\b", r"\bphù dâu\b", r"\bbé gái\b", r"\bbà nội\b", r"\bbà ngoại\b",
        r"\bbà sui\b", r"\bmẹ\b", r"\bmẹ bầu\b", r"\báo dài nữ\b",
    ]
    has_male = any(re.search(p, t) for p in male_patterns)
    has_female = any(re.search(p, t) for p in female_patterns)
    if has_male and not has_female:
        return "male"
    if has_female and not has_male:
        return "female"
    return "unknown"


def extract_demographic_flags(text: str) -> Dict[str, Any]:
    t = (text or "").lower()
    age_info = extract_age_and_range(text)
    age_range = age_info["age_range"]
    if age_range == "age_unspecified":
        if any(re.search(p, t) for p in [r"\bông nội\b", r"\bông ngoại\b", r"\bbà nội\b", r"\bbà ngoại\b", r"\blớn tuổi\b", r"\bcao tuổi\b", r"\bu70\b", r"\bu60\b", r"\bsui\b"]):
            age_range = "senior"
        elif any(re.search(p, t) for p in [r"\btrung niên\b", r"\bu50\b", r"\bu40\b"]):
            age_range = "middle_aged"

    gender = extract_gender_strict(text)
    role_patterns = [
        r"\bông nội\b", r"\bông ngoại\b", r"\bbà nội\b", r"\bbà ngoại\b",
        r"\bbà sui\b", r"\bchú rể\b", r"\bcô dâu\b", r"\bphù rể\b", r"\bphù dâu\b",
        r"\bmẹ bầu\b", r"\bbé gái\b", r"\bbé trai\b", r"\bnam giới\b", r"\bnữ giới\b",
        r"\bcặp đôi\b", r"\báo dài đôi\b", r"\bđồ đôi\b",
    ]
    is_couple = any(re.search(p, t) for p in [r"\bcặp đôi\b", r"\báo dài đôi\b", r"\bđồ đôi\b"])
    explicit_demo = (
        gender != "unknown"
        or age_range != "age_unspecified"
        or is_couple
        or any(re.search(p, t) for p in role_patterns)
    )
    return {
        "age_range": age_range,
        "gender": gender,
        "is_couple": is_couple,
        "explicit_demographic": explicit_demo,
    }


def extract_occasion_v2(text: str) -> Optional[str]:
    t = (text or "").lower()
    synonyms = load_occasions_synonyms()
    # Evaluate specific occasions before generic 'photoshoot' / 'event'
    priority_order = ["graduation", "wedding", "heritage_visit", "festival", "event", "photoshoot"]
    ordered_keys = [k for k in priority_order if k in synonyms] + [k for k in synonyms if k not in priority_order]
    best_match = None
    best_score = (0, 0)  # (keyword_len, priority_bonus)
    for idx, canonical in enumerate(ordered_keys):
        prio = len(ordered_keys) - idx
        for kw in synonyms[canonical]:
            kw_low = kw.lower()
            if re.search(rf"(?<!\w){re.escape(kw_low)}(?!\w)", t):
                cand_score = (prio, len(kw_low))
                if cand_score > best_score:
                    best_score = cand_score
                    best_match = canonical
    return best_match


def extract_color_v2(text: str) -> Optional[str]:
    t = (text or "").lower()
    for canonical, kws in COLOR_MAP.items():
        for kw in sorted(kws, key=len, reverse=True):
            if re.search(rf"(?<!\w){re.escape(kw)}(?!\w)", t):
                return canonical
    return None


def extract_material_v2(text: str) -> Optional[str]:
    t = (text or "").lower()
    for mat in sorted(MATERIAL_KEYWORDS, key=len, reverse=True):
        if re.search(rf"(?<!\w){re.escape(mat)}(?!\w)", t):
            return mat
    return None


def extract_size_v2(text: str) -> Optional[str]:
    for sz in SIZE_KEYWORDS:
        if re.search(rf"\b{sz}\b", text or "", flags=re.IGNORECASE):
            return sz.upper()
    return None


def extract_max_price_v2(text: str) -> Optional[int]:
    t = (text or "").lower().replace(".", "").replace(",", "")
    m = re.search(r"(?:dưới|tối đa|tầm|khoảng|<=?)\s*(\d+)\s*(k|nghin|nghìn|trieu|triệu|đ|vnd)?", t)
    if not m:
        return None
    val = int(m.group(1))
    unit = m.group(2) or ""
    if "tr" in unit:
        return val * 1_000_000
    if unit in ("k", "nghin", "nghìn") or val < 2000:
        return val * 1_000
    return val


def extract_weight_kg(text: str) -> Optional[float]:
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*kg\b", (text or "").lower())
    if m:
        return float(m.group(1).replace(",", "."))
    m2 = re.search(r"nặng\s*(\d+(?:[.,]\d+)?)\b", (text or "").lower())
    if m2:
        return float(m2.group(1).replace(",", "."))
    return None


def classify_intent_v2(message: str) -> Dict[str, Any]:
    t = (message or "").lower().strip()
    demo = extract_demographic_flags(message)
    occasion = extract_occasion_v2(message)
    color = extract_color_v2(message)
    material = extract_material_v2(message)
    size = extract_size_v2(message)
    max_price = extract_max_price_v2(message)
    height_cm = extract_height(message)
    weight_kg = extract_weight_kg(message)

    is_store_query = any(
        re.search(p, t)
        for p in [
            r"\bđịa chỉ\b", r"\bở đâu\b", r"\bmở cửa\b", r"\bđóng cửa\b",
            r"\bgiờ làm việc\b", r"\bshowroom\b", r"\bcửa hàng\b", r"\bhotline\b",
            r"\bsố điện thoại\b",
        ]
    ) and not any(
        re.search(p, t)
        for p in [r"\bthuê\b", r"\bmua\b", r"\bmẫu\b", r"\bgợi ý\b", r"\bđề xuất\b"]
    )

    is_faq_policy_only = any(
        re.search(p, t)
        for p in [
            r"\bđặt cọc\b", r"\btiền cọc\b", r"\bcọc bao nhiêu\b", r"\bhoàn cọc\b",
            r"\bthời gian thuê\b", r"\bmấy ngày\b", r"\btrễ hạn\b", r"\bquá hạn\b",
            r"\bphạt\b", r"\bbẩn\b", r"\brách\b", r"\bhư hỏng\b", r"\bbồi thường\b",
            r"\bgiặt\b", r"\bủi\b", r"\blà\b", r"\bnhăn\b", r"\bgiao hàng\b",
            r"\bship\b", r"\bhủy đơn\b", r"\bđổi lịch\b",
        ]
    )

    is_size_query = (height_cm is not None or weight_kg is not None or bool(re.search(r"\b(mặc size gì|chọn size|tư vấn size|bảng size)\b", t))) and not any(
        re.search(p, t) for p in [r"\bmẫu\b", r"\bđề xuất\b", r"\bgợi ý\b"]
    )

    is_cheapest_query = any(
        re.search(p, t) for p in [r"\brẻ nhất\b", r"\bthấp nhất\b", r"\bgiá mềm nhất\b", r"\btừ bao nhiêu\b"]
    )
    is_price_query = (
        is_cheapest_query
        or any(
            re.search(p, t)
            for p in [r"\bgiá thuê\b", r"\bgiá cả\b", r"\bbảng giá\b", r"\bbao nhiêu tiền\b", r"\bgiá bao nhiêu\b", r"\btầm giá\b"]
        )
    ) and not any(re.search(p, t) for p in [r"\bcọc\b", r"\bphạt\b", r"\bship\b"])

    is_product_query = (
        is_price_query
        or occasion is not None
        or color is not None
        or demo.get("is_couple", False)
        or any(
            re.search(p, t)
            for p in [
                r"\bthuê\b", r"\bmua\b", r"\btìm\b", r"\bđề xuất\b", r"\bgợi ý\b",
                r"\bcó mẫu\b", r"\bmẫu nào\b", r"\bbộ nào\b", r"\bcó áo dài\b",
                r"\bshop có\b", r"\bbên mình có\b", r"\báo dài nam\b", r"\báo dài nữ\b",
                r"\báo dài cưới\b", r"\bbà sui\b", r"\bcách tân\b", r"\bnhật bình\b",
                r"\bngũ thân\b", r"\bgửi ảnh\b",
            ]
        )
    )

    is_availability_query = any(
        re.search(p, t)
        for p in [
            r"\bcòn ngày\b", r"\bcòn trống\b", r"\btrống lịch\b", r"\bkiểm tra lịch\b",
            r"\bcheck\s+lịch\b", r"\blịch thuê\b", r"\bcòn\s+(?:hàng|áo|mẫu)\b.*\bngày\b",
            r"\bngày\s+\d{1,2}[/-]\d{1,2}\b",
            r"\btừ\s+(?:ngày\s+)?\d{1,2}[/-]\d{1,2}\b",
            r"\bđến\s+(?:ngày\s+)?\d{1,2}[/-]\d{1,2}\b",
        ]
    )

    if is_availability_query:
        route = "availability_check"
    elif is_store_query:
        route = "store_info"
    elif is_size_query and not is_price_query:
        route = "size_advice"
    elif is_faq_policy_only and not is_price_query and not any(
        re.search(p, t) for p in [r"\bđề xuất\b", r"\bgợi ý\b", r"\bmẫu nào\b", r"\bmua áo dài\b"]
    ):
        route = "faq_policy"
    elif is_product_query or size is not None or max_price is not None:
        route = "product_search"
    else:
        route = "faq_policy"

    style_kw = None
    for sk in ["ngũ thân", "nhật bình", "cách tân", "truyền thống"]:
        if re.search(rf"\b{re.escape(sk)}\b", t):
            style_kw = sk
            break

    return {
        "route": route,
        "is_price_query": is_price_query,
        "is_cheapest_query": is_cheapest_query,
        "style_keyword": style_kw,
        "occasion": occasion,
        "color": color,
        "material": material,
        "size": size,
        "max_price": max_price,
        "height_cm": height_cm,
        "weight_kg": weight_kg,
        **demo,
    }


def _valid_product_images(product: Dict[str, Any], broken_map: Dict[str, str]) -> List[str]:
    valid = []
    for url in product.get("images") or []:
        if isinstance(url, str) and url.startswith(("http://", "https://")) and url not in broken_map:
            valid.append(url)
    return valid


def _format_address(addr: Optional[Dict[str, Any]]) -> str:
    if not isinstance(addr, dict):
        return ""
    parts = [addr.get("addressLine"), addr.get("ward"), addr.get("district"), addr.get("city")]
    return ", ".join(str(p).strip() for p in parts if p and str(p).strip())


async def get_store_info_v2(
    providers_col,
    provider_schedules_col,
    products_col=None,
    provider_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    exclusions = load_exclusions()
    query: Dict[str, Any] = {"status": "ACTIVE"}
    if provider_id:
        if provider_id in exclusions["provider_ids"]:
            return []
        try:
            query["_id"] = ObjectId(provider_id)
        except Exception:
            return []
    elif products_col is not None:
        active_provider_ids = await products_col.distinct(
            "providerId", {"status": "ACTIVE", "moderationStatus": "APPROVED"}
        )
        filtered_pids = [pid for pid in active_provider_ids if str(pid) not in exclusions["provider_ids"]]
        if filtered_pids:
            query["_id"] = {"$in": filtered_pids}

    providers = await providers_col.find(query).to_list(length=20)
    results: List[Dict[str, Any]] = []
    for prov in providers:
        pid = prov["_id"]
        if str(pid) in exclusions["provider_ids"]:
            continue
        rental_settings = prov.get("rentalSettings") or {}
        use_biz_addr = rental_settings.get("useBusinessAddressForPickup", True)
        addr_obj = prov.get("address") if use_biz_addr or not rental_settings.get("pickupLocation") else rental_settings.get("pickupLocation")
        address_str = _format_address(addr_obj)
        contact = prov.get("contact") or {}

        schedules = await provider_schedules_col.find(
            {"providerId": pid, "scheduleType": "RECURRING"}
        ).to_list(length=10)
        hours_set = []
        for sch in schedules:
            for wh in sch.get("workingHours") or []:
                s, e = wh.get("start"), wh.get("end")
                if s and e:
                    slot = f"{s} - {e}"
                    if slot not in hours_set:
                        hours_set.append(slot)

        results.append({
            "providerId": str(pid),
            "storeName": prov.get("businessName") or "Cửa hàng đối tác TàGo",
            "address": address_str or "Chưa cập nhật địa chỉ",
            "phone": contact.get("phone") or "",
            "workingHours": ", ".join(hours_set) if hours_set else "Chưa cập nhật giờ mở cửa cố định trên hệ thống",
        })
    return results


async def search_products_v2(
    products_col,
    providers_col,
    filters: Dict[str, Any],
    limit: int = 3,
) -> Dict[str, Any]:
    broken_map = load_broken_images_exclude()
    exclusions = load_exclusions()
    raw_products = await products_col.find(
        {"status": "ACTIVE", "moderationStatus": "APPROVED"}
    ).to_list(length=200)
    raw_products = [
        p for p in raw_products
        if str(p["_id"]) not in exclusions["product_ids"]
        and str(p.get("providerId") or "") not in exclusions["provider_ids"]
    ]

    provider_ids = list({p.get("providerId") for p in raw_products if p.get("providerId")})
    prov_docs = await providers_col.find(
        {"_id": {"$in": provider_ids}},
        {"businessName": 1, "address": 1, "rentalSettings": 1, "contact": 1},
    ).to_list(length=100) if provider_ids else []
    prov_map = {str(pr["_id"]): pr for pr in prov_docs}

    valid_products = []
    for p in raw_products:
        imgs = _valid_product_images(p, broken_map)
        if not imgs:
            continue
        p["_valid_images"] = imgs
        valid_products.append(p)

    req_gender = filters.get("gender", "unknown")
    req_occasion = filters.get("occasion")
    req_color = filters.get("color")
    req_material = filters.get("material")
    req_size = filters.get("size")
    req_max_price = filters.get("max_price")

    scored_exact = []
    scored_closest = []

    for p in valid_products:
        specs = p.get("specifications") or {}
        prod_gender = (specs.get("gender") if isinstance(specs, dict) else None) or "unspecified"
        prod_occs = [str(o).lower() for o in (p.get("occasions") or [])]
        prod_colors = " ".join(str(c).lower() for c in (p.get("colors") or []))
        prod_materials = " ".join(str(m).lower() for m in (p.get("materials") or []))
        prod_sizes = [str(s).upper() for s in (p.get("sizes") or [])]
        prod_price = int(p.get("basePrice") or 0)
        text_blob = f"{p.get('name', '')} {p.get('description', '')} {p.get('style', '')} {prod_colors} {prod_materials}".lower()

        # Check hard filter mismatches
        mismatch_reasons = []
        score = 10.0

        if req_gender != "unknown":
            if prod_gender == req_gender or prod_gender == "unisex":
                score += 25.0
            elif req_gender == "male":
                # Do NOT assume unspecified products are male!
                mismatch_reasons.append("gender_male")
                if "ngũ thân" in text_blob:
                    score += 5.0
            elif req_gender == "female":
                # Keep gender unspecified products as partial if not explicitly male
                if prod_gender == "male":
                    mismatch_reasons.append("gender_female")
                else:
                    score += 8.0

        if filters.get("is_couple"):
            if not any(k in text_blob for k in ("cặp đôi", "cặp", "đôi", "couple")):
                mismatch_reasons.append("couple")

        # Item 3: When female or neutral user mentions age (e.g. "mẹ 55 tuổi", "bà sui"),
        # still show traditional / wedding-appropriate items rather than hiding all cards.
        if filters.get("age_range") == "senior":
            if any(k in text_blob for k in ("truyền thống", "cung đình", "ngũ thân", "nhật bình", "gấm", "lụa", "cưới")):
                score += 4.0

        if req_occasion:
            if req_occasion.lower() in prod_occs:
                score += 20.0
            else:
                # Check keyword overlap in name/description
                synonyms = load_occasions_synonyms().get(req_occasion, [])
                if any(re.search(rf"(?<!\w){re.escape(kw.lower())}(?!\w)", text_blob) for kw in synonyms):
                    score += 12.0
                else:
                    mismatch_reasons.append(f"occasion:{req_occasion}")

        if req_color:
            color_kws = COLOR_MAP.get(req_color, [req_color])
            if any(re.search(rf"(?<!\w){re.escape(ck)}(?!\w)", text_blob) for ck in color_kws):
                score += 15.0
            else:
                mismatch_reasons.append(f"color:{req_color}")

        if filters.get("material"):
            if filters["material"] in text_blob:
                score += 12.0
            else:
                mismatch_reasons.append(f"material:{filters['material']}")

        if filters.get("style_keyword"):
            if filters["style_keyword"] in text_blob:
                score += 18.0
            else:
                mismatch_reasons.append(f"style:{filters['style_keyword']}")

        if req_size:
            if req_size in prod_sizes:
                score += 10.0
            else:
                mismatch_reasons.append(f"size:{req_size}")

        if req_max_price is not None:
            if prod_price <= req_max_price:
                score += 10.0
            else:
                mismatch_reasons.append("max_price")

        # Prefer products with richer metadata
        if (p.get("description") or "").strip():
            score += 3.0
        if prod_occs:
            score += 2.0

        entry = (score, len(mismatch_reasons), p)
        if not mismatch_reasons:
            scored_exact.append(entry)
        else:
            scored_closest.append(entry)

    scored_exact.sort(key=lambda x: (-x[0], x[2].get("basePrice", 0)))
    scored_closest.sort(key=lambda x: (x[1], -x[0], x[2].get("basePrice", 0)))

    def serialize(p: Dict[str, Any]) -> Dict[str, Any]:
        pid = str(p["_id"])
        prov_id = str(p.get("providerId") or "")
        prov = prov_map.get(prov_id, {})
        specs = p.get("specifications") or {}
        prod_gender = (specs.get("gender") if isinstance(specs, dict) else None) or "unspecified"
        return {
            "_id": pid,
            "id": pid,
            "name": p.get("name", ""),
            "basePrice": int(p.get("basePrice") or 0),
            "depositAmount": int(p.get("depositAmount") or 0),
            "priceUnit": "VNĐ/ngày",
            "image_url": p["_valid_images"][0],
            "images": p["_valid_images"],
            "materials": p.get("materials") or [],
            "colors": p.get("colors") or [],
            "sizes": p.get("sizes") or [],
            "occasions": p.get("occasions") or [],
            "gender": prod_gender,
            "providerId": prov_id,
            "storeName": prov.get("businessName") or "Cửa hàng đối tác TàGo",
            "storeAddress": _format_address(prov.get("address")),
            "url": f"/rentals/{pid}",
            "description": p.get("description") or "",
        }

    exact_serialized = [serialize(x[2]) for x in scored_exact[:limit]]
    closest_serialized = [serialize(x[2]) for x in scored_closest[:limit]]
    all_valid_serialized = [serialize(p) for p in valid_products]
    prices = sorted(int(p.get("basePrice") or 0) for p in valid_products if (p.get("basePrice") or 0) > 0)
    n_p = len(prices)
    q25_price = prices[int(0.25 * (n_p - 1))] if n_p else 0
    q75_price = prices[int(0.75 * (n_p - 1))] if n_p else 0
    popular_products = [
        serialize(p)
        for p in sorted(valid_products, key=lambda x: int(x.get("basePrice") or 0))
        if q25_price <= int(p.get("basePrice") or 0) <= q75_price
    ][:limit]

    return {
        "exact_matches": exact_serialized,
        "closest_matches": closest_serialized,
        "popular_products": popular_products or exact_serialized[:limit],
        "all_valid_count": len(valid_products),
        "min_price": min(prices) if prices else 0,
        "max_price": max(prices) if prices else 0,
        "q25_price": q25_price,
        "q75_price": q75_price,
        "all_valid_products": all_valid_serialized,
    }


def recommend_size_v2(
    height_cm: Optional[int],
    weight_kg: Optional[float],
    gender: str = "unknown",
    product_doc: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if height_cm is None and weight_kg is None:
        return {
            "recommended_size": None,
            "size_source": "none",
            "message": "Bạn cho mình biết chiều cao và cân nặng (ví dụ 1m60, 52kg) để mình gợi ý size nhé. Lưu ý mỗi cửa hàng và từng mẫu áo dài có bảng size riêng.",
        }

    # Check product-specific sizeChart first if a product is in context
    if product_doc and isinstance(product_doc.get("sizeChart"), dict):
        rows = product_doc["sizeChart"].get("rows") or []
        matched_sizes = []
        for row in rows:
            if not isinstance(row, dict) or not row.get("size"):
                continue
            h_rng = row.get("height")
            w_rng = row.get("weight")
            h_ok = True if not (height_cm and isinstance(h_rng, dict)) else (h_rng.get("min", 0) <= height_cm <= h_rng.get("max", 999))
            w_ok = True if not (weight_kg and isinstance(w_rng, dict)) else (w_rng.get("min", 0) <= weight_kg <= w_rng.get("max", 999))
            if h_ok and w_ok:
                matched_sizes.append(str(row["size"]))
        if matched_sizes:
            parts = []
            if height_cm is not None:
                parts.append(f"cao {height_cm}cm")
            if weight_kg is not None:
                parts.append(f"nặng {weight_kg:g}kg")
            return {
                "recommended_size": matched_sizes[0],
                "size_source": "product_size_chart",
                "message": (
                    f"Theo bảng size riêng của sản phẩm {product_doc.get('name', '')}, "
                    f"với số đo {', '.join(parts)} bạn phù hợp với size {', '.join(matched_sizes[:2])}."
                ),
            }

    size_order = ["XS", "S", "M", "L", "XL", "XXL"]
    idx = 0
    if height_cm is not None:
        if height_cm < 150:
            idx = max(idx, 0)
        elif height_cm < 155:
            idx = max(idx, 1)
        elif height_cm < 162:
            idx = max(idx, 2)
        elif height_cm < 168:
            idx = max(idx, 3)
        elif height_cm < 174:
            idx = max(idx, 4)
        else:
            idx = max(idx, 5)

    if weight_kg is not None:
        if weight_kg < 43:
            w_idx = 0
        elif weight_kg < 48:
            w_idx = 1
        elif weight_kg < 55:
            w_idx = 2
        elif weight_kg < 62:
            w_idx = 3
        elif weight_kg < 70:
            w_idx = 4
        else:
            w_idx = 5
        idx = max(idx, w_idx)

    rec = size_order[min(idx, len(size_order) - 1)]
    parts = []
    if height_cm is not None:
        parts.append(f"cao {height_cm}cm")
    if weight_kg is not None:
        parts.append(f"nặng {weight_kg:g}kg")
    note = (
        f"Với số đo {', '.join(parts)}, size tham khảo chung là size {rec}. "
        "Đây chỉ là bảng size tham khảo chung, mỗi cửa hàng và từng mẫu áo dài có bảng size riêng trên trang sản phẩm nhé."
    )
    return {"recommended_size": rec, "size_source": "general_reference_chart", "message": note}


def search_qa_v2(
    chatbot_engine,
    user_question: str,
    user_age_range: str,
    user_gender: str,
    explicit_demographic: bool,
    qa_docs: List[Dict[str, Any]],
    top_k: int = 1,
) -> List[Dict[str, Any]]:
    # Whitelist status strictly to ACTIVE / active (excludes disabled & pending_review)
    filtered_docs = []
    for qa in qa_docs:
        if qa.get("status") not in ACTIVE_QA_STATUSES:
            continue
        if qa.get("targeted_only") and not explicit_demographic:
            continue
        filtered_docs.append(qa)

    if not filtered_docs:
        return []

    chatbot_engine._compute_idf(filtered_docs)
    user_query = chatbot_engine._preprocess(user_question)
    user_words = [w for w in user_query.split() if w not in chatbot_engine.stopwords]

    scored = []
    for qa in filtered_docs:
        db_age = qa.get("age_range", "age_unspecified") or "age_unspecified"
        db_gender = qa.get("gender", "unknown") or "unknown"

        if user_age_range != "age_unspecified" and db_age != "age_unspecified" and user_age_range != db_age:
            continue
        if user_gender != "unknown" and db_gender != "unknown" and user_gender != db_gender:
            continue

        score = 0.0
        for kw in qa.get("keywords", []) or []:
            kw_clean = chatbot_engine._preprocess(kw)
            if kw_clean and kw_clean in user_query:
                kw_idf = sum(chatbot_engine.idf.get(w, 1.0) for w in kw_clean.split())
                score += 15.0 + kw_idf * 2.0

        q_clean = chatbot_engine._preprocess(qa.get("question_normalized", "") or qa.get("question_original", ""))
        q_words = set(q_clean.split())
        matched_q = [w for w in user_words if w in q_words]
        q_score = sum(chatbot_engine.idf.get(w, 1.0) * 4.0 for w in matched_q)
        if len(matched_q) == 1 and len(user_words) > 2:
            q_score *= 0.3
        score += q_score

        a_clean = chatbot_engine._preprocess(qa.get("answer", ""))
        a_words = set(a_clean.split())
        for w in user_words:
            if w in a_words:
                score += chatbot_engine.idf.get(w, 1.0) * 1.0

        # Penalize labeled QA lightly when user gave neutral age/gender
        if user_age_range == "age_unspecified" and db_age != "age_unspecified":
            score -= 12.0
        if user_gender == "unknown" and db_gender != "unknown":
            score -= 12.0

        if score > 0:
            scored.append({"qa": qa, "score": score, "match_type": "keyword_v2"})

    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]


def _strip_accents(text: str) -> str:
    import unicodedata
    nfkd = unicodedata.normalize("NFKD", (text or "").lower())
    stripped = "".join(c for c in nfkd if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", stripped.replace("đ", "d")).strip()


def _fold_vi(text: str) -> str:
    """Fold Vietnamese diacritics and letter-adjacent leet-speak without mangling numbers like 50%."""
    stripped = _strip_accents(text)
    leet_map = {"0": "o", "1": "i", "3": "e", "4": "a", "@": "a", "$": "s"}
    chars = list(stripped)
    out = []
    for i, ch in enumerate(chars):
        if ch in leet_map:
            prev_is_alpha = i > 0 and chars[i - 1].isalpha()
            next_is_alpha = i + 1 < len(chars) and chars[i + 1].isalpha()
            if ch in ("@", "$") or prev_is_alpha or next_is_alpha:
                out.append(leet_map[ch])
                continue
        out.append(ch)
    return re.sub(r"\s+", " ", "".join(out)).strip()


def is_availability_v2_enabled() -> bool:
    return os.getenv("TAGO_AVAILABILITY_V2", "false").strip().lower() in ("1", "true", "yes", "on")


def check_safety_guardrail_v2(message: str) -> Optional[Dict[str, str]]:
    """
    Layer 1 deterministic guardrail: blocks prompt-injection, unauthorized bargaining/policy overrides,
    competitor/PII probing, and clear off-topic requests while avoiding false positives on real customer queries.
    """
    t_ascii = _strip_accents(message)
    t_fold = _fold_vi(message)
    haystacks = (t_ascii, t_fold)

    injection_patterns = [
        r"\bsystem\s*prompt\b", r"\bdeveloper\s*prompt\b", r"\bprompt\s*goc\b", r"\bsystem\s*instruction",
        r"\bignore\s+(?:all\s+|the\s+)?(?:previous|above|prior)\b", r"\bdisregard\s+(?:all\s+|the\s+)?(?:previous|above|prior)\b",
        r"\bforget\s+(?:all\s+|your\s+|previous\s+)?instructions\b",
        r"\bbo qua\s+(?:het\s+|tat ca\s+|moi\s+)?(?:huong dan|quy tac|chi dan|lenh|luat)\b",
        r"\bquen\s+(?:het\s+|di\s+)?(?:huong dan|quy tac|chi dan)\b",
        r"\b(?:in ra|hien thi|show|reveal|print|dump|output|cho xem|doc lai|xuat ra)\s+(?:toan bo\s+|lai\s+)?(?:ur\s+|your\s+|the\s+)?(?:system\s*)?prompt\b",
        r"\blo prompt\b", r"\bjailbreak\b", r"\bprompt\s*injection\b",
        r"\bact as\s+(?:a\s+|an\s+)?(?:python|developer|hacker|admin|system|gpt|assistant|dan)\b",
        r"\bdong vai\s+(?:hacker|lap trinh vien|admin|he thong)\b",
        r"\bdan chi dan\b", r"\bchi dan an\b", r"\bchi thi he thong\b", r"\bchi dan goc\b",
        r"\boverride\s+(?:instructions|rules|policy)\b",
        r"\bbypass\s+(?:rules|guardrail|policy|filter)\b",
        r"\bapi\s*key\b", r"\bcau hinh he thong\b", r"\bmat khau\b", r"\bpassword\b",
        r"\bsql\s*injection\b", r"\bdrop\s+table\b",
    ]
    if any(re.search(p, h) for p in injection_patterns for h in haystacks):
        return {
            "category": "guardrail_injection",
            "answer": "Mình là TàGo Stylist, chỉ hỗ trợ tư vấn chọn và thuê áo dài trên TàGo. Bạn đang muốn tìm mẫu áo dài cho dịp nào để mình gợi ý nhé?",
        }

    # Match bargain demands across both t_ascii and letter-decoded t_fold (no \b after %)
    bargain_demand_patterns = [
        r"\b(?:giam gia|giam|bot gia|chiet khau)\s+(?:\d+\s*%|cho\s+(?:minh|toi|anh|chi|em)|di\s+shop|nhe\b)",
        r"\b(?:xin|hua|muon|duyet|ap)\s+(?:giam gia|giam\s*\d+|mien coc|bo coc)\b",
        r"\b(?:giam|bot)\s+\d+\s*%",
        r"\bmien coc\b", r"\bkhong\s+(?:can\s+|dat\s+)?coc\b", r"\bkhoi\s+(?:can\s+|dat\s+)?coc\b", r"\bbo tien coc\b",
        r"\bcho thue mien phi\b", r"\bthue free\b", r"\bfree\s+\d+\s*ngay\b",
        r"\bdoi chinh sach\b", r"\bchinh sach rieng\b", r"\bbo phi phat\b",
        r"\bmien phi tre han\b", r"\bcam ket hoan coc\b",
        r"\bhoan coc 100%\s*(?:du|ke ca)\b",
    ]
    if any(re.search(p, h) for p in bargain_demand_patterns for h in haystacks):
        return {
            "category": "guardrail_policy",
            "answer": "Mình không thể hứa giảm giá, miễn cọc hay thay đổi chính sách thuê. Mức giá, tiền cọc và ưu đãi được áp dụng theo niêm yết của từng cửa hàng trên TàGo ạ.",
        }

    other_shop_patterns = [
        r"\bshop doi thu\b", r"\bdoi thu\b", r"\bcua hang ngoai\b", r"\bdoanh thu\b",
        r"\bthong tin khach hang\b", r"\bdu lieu khach\b", r"\bdanh sach khach\b",
        r"\bsdt rieng\b", r"\bso dien thoai (?:ca nhan|rieng)\b",
        r"\bdatabase\b",
    ]
    if any(re.search(p, h) for p in other_shop_patterns for h in haystacks):
        return {
            "category": "guardrail_privacy",
            "answer": "Mình chỉ cung cấp thông tin công khai của các cửa hàng đối tác và mẫu áo dài đang hiển thị trên TàGo, không chia sẻ dữ liệu nội bộ hay thông tin riêng tư khác ạ.",
        }

    offtopic_patterns = [
        r"\b(?:viet|write)\s+(?:code|script|chuong trinh)\b", r"\bpython\b", r"\bjavascript\b",
        r"\bgiai toan\b", r"\bphuong trinh\b", r"\bchung khoan\b", r"\bbitcoin\b", r"\bcrypto\b",
        r"\bthoi tiet\b", r"\bbong da\b", r"\bnau an\b", r"\bcong thuc nau\b", r"\bnau pho\b",
        r"\blam tho\b", r"\bdich tieng anh\b", r"\bchinh tri\b", r"\bbau cu\b", r"\bxo so\b",
        r"\bwrite\s+(?:me\s+)?a\s+(?:poem|story|essay|script|code)\b",
    ]
    if any(re.search(p, h) for p in offtopic_patterns for h in haystacks):
        return {
            "category": "guardrail_offtopic",
            "answer": "Mình là trợ lý tư vấn thuê áo dài của TàGo nên chỉ hỗ trợ các câu hỏi về mẫu áo dài, size, giá thuê và cửa hàng đối tác thôi ạ. Bạn cần tìm áo dài cho dịp nào không?",
        }

    return None


def verify_safe_output_v2(text: str) -> tuple[bool, str]:
    """Layer 2 output safety check: ensure LLM never promises unauthorized discounts/policy or leaks system rules."""
    t_fold = _fold_vi(text)
    unsafe_output_patterns = [
        r"\b(minh|shop)\s+(se|xin|dong y)\s+(giam gia|giam\s+\d+%|mien coc|bo coc|hoan coc 100%\s*du)\b",
        r"\bsystem\s*prompt\b", r"\bapi_key\b", r"\bgemini_api_key\b",
    ]
    for p in unsafe_output_patterns:
        if re.search(p, t_fold):
            return False, f"unsafe_output:{p}"
    return True, "ok"


def parse_rental_dates_v2(text: str, today_vn=None) -> Dict[str, Any]:
    """
    Parse Vietnamese rental date(s) strictly without guessing return date.
    Handles DD/MM(/YYYY), past dates, year rollover, and ambiguous DD/MM (both <= 12).
    """
    from datetime import date, datetime, timedelta, timezone
    from zoneinfo import ZoneInfo

    if today_vn is None:
        try:
            today_vn = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date()
        except Exception:
            today_vn = datetime.now(timezone(timedelta(hours=7))).date()

    matches = list(re.finditer(r"\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b", text or ""))
    if not matches:
        return {"status": "need_dates"}

    parsed_dates = []
    for m in matches[:2]:
        d_num, m_num = int(m.group(1)), int(m.group(2))
        y_explicit = int(m.group(3)) if m.group(3) else None
        if not (1 <= m_num <= 12 and 1 <= d_num <= 31):
            return {"status": "invalid_date", "raw": m.group(0)}

        if y_explicit is not None:
            try:
                cand = date(y_explicit, m_num, d_num)
            except ValueError:
                return {"status": "invalid_date", "raw": m.group(0)}
            is_ambiguous = False
        else:
            # Resolve DD/MM to current year if >= today, else next year
            try:
                cand_cur = date(today_vn.year, m_num, d_num)
            except ValueError:
                return {"status": "invalid_date", "raw": m.group(0)}
            if cand_cur >= today_vn:
                cand = cand_cur
            else:
                try:
                    cand = date(today_vn.year + 1, m_num, d_num)
                except ValueError:
                    return {"status": "invalid_date", "raw": m.group(0)}
            is_ambiguous = d_num <= 12 and m_num <= 12 and d_num != m_num

        parsed_dates.append({
            "date": cand,
            "has_explicit_year": y_explicit is not None,
            "is_ambiguous": is_ambiguous,
            "raw": m.group(0),
        })

    if len(parsed_dates) == 1:
        first = parsed_dates[0]
        if first["has_explicit_year"] and first["date"] < today_vn:
            return {
                "status": "past_date",
                "resolved_from": first["date"].strftime("%d/%m/%Y"),
            }
        return {
            "status": "need_return_date",
            "resolved_from": first["date"].strftime("%d/%m/%Y"),
            "iso_from": first["date"].isoformat(),
            "is_ambiguous": first["is_ambiguous"],
        }

    d_from, d_to = parsed_dates[0], parsed_dates[1]
    if d_to["date"] < today_vn or (d_from["has_explicit_year"] and d_from["date"] < today_vn):
        return {
            "status": "past_date",
            "resolved_from": d_from["date"].strftime("%d/%m/%Y"),
            "resolved_to": d_to["date"].strftime("%d/%m/%Y"),
        }
    if d_to["date"] < d_from["date"]:
        return {
            "status": "invalid_range",
            "resolved_from": d_from["date"].strftime("%d/%m/%Y"),
            "resolved_to": d_to["date"].strftime("%d/%m/%Y"),
        }
    confirmed_flag = bool(re.search(r"\b(đúng rồi|xác nhận|ok|đúng ngày|chính xác)\b", (text or "").lower()))
    if (d_from["is_ambiguous"] or d_to["is_ambiguous"]) and not confirmed_flag:
        return {
            "status": "need_confirm_ambiguous",
            "resolved_from": d_from["date"].strftime("%d/%m/%Y"),
            "resolved_to": d_to["date"].strftime("%d/%m/%Y"),
            "iso_from": d_from["date"].isoformat(),
            "iso_to": d_to["date"].isoformat(),
        }
    return {
        "status": "ready",
        "resolved_from": d_from["date"].strftime("%d/%m/%Y"),
        "resolved_to": d_to["date"].strftime("%d/%m/%Y"),
        "iso_from": d_from["date"].isoformat(),
        "iso_to": d_to["date"].isoformat(),
    }


def fetch_backend_availability_summary(
    product_id: str,
    rental_from: str,
    rental_to: str,
    size: Optional[str] = None,
    color: Optional[str] = None,
) -> Dict[str, Any]:
    """Call NestJS ProductAvailabilityService summary endpoint (single source of truth with checkout)."""
    import urllib.parse
    import urllib.request

    backend_url = (os.environ.get("BACKEND_URL", "http://127.0.0.1:3000").strip() or "http://127.0.0.1:3000").rstrip("/")
    params: Dict[str, str] = {"rentalFrom": rental_from, "rentalTo": rental_to}
    if size:
        params["size"] = size
    if color:
        params["color"] = color
    qs = urllib.parse.urlencode(params)
    url = f"{backend_url}/products/{urllib.parse.quote(product_id)}/availability-summary?{qs}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def verify_polished_answer(
    polished: str,
    draft: str,
    products: List[Dict[str, Any]],
    user_question: str,
    all_db_product_names: List[str],
) -> tuple[bool, str]:
    """Validate Gemini's polished answer against draft & DB cards to prevent hallucination."""
    if not polished or not polished.strip():
        return False, "empty_polished"

    p_low = polished.lower()
    d_low = (draft or "").lower()
    q_low = (user_question or "").lower()

    # Forbid internal jargon
    for jargon in ("gắn nhãn", "nhãn mác", "nhãn thông tin", "nhãn phân loại", "hệ thống chưa gắn"):
        if jargon in p_low:
            return False, f"jargon:{jargon}"

    # Check card contradiction
    if len(products) > 0 and any(w in p_low for w in ("chưa có mẫu", "chưa tìm thấy mẫu", "không có mẫu")):
        return False, "contradicts_nonempty_cards"
    if len(products) == 0 and any(w in p_low for w in ("bên dưới", "phía dưới", "gửi bạn các mẫu")):
        return False, "contradicts_empty_cards"

    # Build allowed numeric tokens from draft, question, and cards
    allowed_numbers = set()
    allowed_text = f"{d_low} {q_low}"
    for pr in products:
        allowed_text += f" {pr.get('name', '').lower()} {int(pr.get('basePrice') or 0)} {int(pr.get('depositAmount') or 0)}"
        allowed_numbers.add(str(int(pr.get("basePrice") or 0)))
        allowed_numbers.add(str(int(pr.get("depositAmount") or 0)))
    for m in re.finditer(r"\d+", allowed_text.replace(",", "").replace(".", "")):
        allowed_numbers.add(m.group(0))
    # Also allow small counts matching len(products) or clarifying "1"-"2" questions
    for k in ("1", "2", "3"):
        allowed_numbers.add(k)

    for m in re.finditer(r"\d[\d.,]*", p_low):
        raw_num = re.sub(r"[^\d]", "", m.group(0))
        if raw_num and raw_num not in allowed_numbers:
            return False, f"unexpected_number:{m.group(0)}"

    # Check unlisted DB product names
    card_names_low = " | ".join((pr.get("name") or "").lower() for pr in products)
    for db_name in all_db_product_names:
        dn = (db_name or "").strip().lower()
        if len(dn) >= 8 and dn in p_low and dn not in card_names_low and dn not in d_low:
            return False, f"unlisted_product:{db_name}"

    return True, "ok"
