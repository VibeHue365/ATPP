import hmac
import os
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from db.connection import (
    db,
    products_col,
    providers_col,
    provider_schedules_col,
    chat_sessions_col,
    chat_feedback_col,
)
from chatbot.chatbot_engine import ChatbotEngine
from chatbot.normalization import extract_age_and_range, extract_gender
from chatbot.tools_v2 import (
    ACTIVE_QA_STATUSES,
    COLOR_MAP,
    check_safety_guardrail_v2,
    classify_intent_v2,
    fetch_backend_availability_summary,
    get_store_info_v2,
    is_availability_v2_enabled,
    is_v2_enabled,
    parse_rental_dates_v2,
    recommend_size_v2,
    search_products_v2,
    search_qa_v2,
    strip_markdown,
    verify_polished_answer,
    verify_safe_output_v2,
)
from tagging.schemas import TaggingRequest, TaggingResponse
from tagging.tagging_engine import suggest_tags
from vision.clip_engine import InvalidImageError
from vision.product_draft import draft_from_photos
from vision.schemas import ProductDraftRequest, ProductDraftResponse, VisualMatch, VisualMatchRequest
from vision.visual_search import match_products, start_warm_up
from combo_suggester.schemas import ComboSuggestionRequest, ComboSuggestionResponse
from combo_suggester.combo_engine import suggest_combo
from admin_insights.schemas import AdminInsightsRequest, AdminInsightsResponse
from admin_insights.insights_engine import generate_admin_insights
from size_chart import router as size_chart_router

app    = FastAPI(title="AI Style Matching", version="2.0")
app.include_router(size_chart_router)
chatbot = ChatbotEngine()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ImageChatRequest(BaseModel):
    message: str = ""
    image_base64: str
    mime_type: str = "image/jpeg"


@app.post("/tagging/suggest", response_model=TaggingResponse)
async def suggest_smart_tags(request: TaggingRequest):
    return suggest_tags(request)


# Plain `def`: FastAPI runs it in a worker thread, so CLIP's CPU work does not
# block the chatbot and tagging requests on the event loop.
@app.post("/visual-search/match", response_model=list[VisualMatch])
def visual_search_match(request: VisualMatchRequest):
    try:
        return match_products(request)
    except InvalidImageError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


# UC-C10: suggest a name and description from the provider's photos (same local CLIP).
@app.post("/vision/describe-product", response_model=ProductDraftResponse)
def describe_product_photos(request: ProductDraftRequest):
    try:
        return draft_from_photos(request)
    except InvalidImageError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


start_warm_up()


@app.post("/combos/suggest", response_model=ComboSuggestionResponse)
async def suggest_combo_endpoint(request: ComboSuggestionRequest):
    """
    AI hỗ trợ tạo combo từ Áo dài và Gói chụp ảnh cho Provider
    """
    return await suggest_combo(request)


@app.post("/admin/analytics-insights", response_model=AdminInsightsResponse)
async def admin_analytics_insights_endpoint(request: AdminInsightsRequest):
    """
    AI hỗ trợ Admin tổng hợp và phân tích dữ liệu người dùng & chất lượng shop
    """
    return await generate_admin_insights(request)


async def _get_product_context(limit: int = 10) -> str:
    """Fetch top products from VIBE_Hue.products and format as a context string for Gemini RAG."""
    try:
        products = await products_col.find(
            {"status": "ACTIVE"},
            {"_id": 1, "name": 1, "description": 1, "basePrice": 1, "materials": 1, "colors": 1, "sizes": 1, "specifications": 1, "images": 1}
        ).limit(limit).to_list(length=limit)

        if not products:
            return ""

        lines = []
        for p in products:
            specs = dict(p.get("specifications") or {})
            spec_str = ", ".join(f"{k}: {v}" for k, v in specs.items()) if specs else ""
            line = (
                f"- ID: {str(p['_id'])} | "
                f"Tên: {p.get('name', 'N/A')} | "
                f"Giá thuê: {p.get('basePrice', 0):,}đ | "
                f"Chất liệu: {', '.join(p.get('materials', []) or ['N/A'])} | "
                f"Màu sắc: {', '.join(p.get('colors', []) or ['N/A'])} | "
                f"Kích cỡ: {', '.join(p.get('sizes', []) or ['N/A'])}"
                + (f" | Đặc điểm: {spec_str}" if spec_str else "")
                + (f" | Mô tả: {p['description'][:120]}" if p.get('description') else "")
            )
            lines.append(line)

        return "\n".join(lines)
    except Exception as e:
        print(f"[ProductContext Error] {e}")
        return ""


@app.get("/")
async def root():
    return {"message": "AI Style Matching API đang chạy ✅"}


# ════════════════════════════════════════════════════════════════
# CHATBOT ENDPOINTS (UC-M06)
# ════════════════════════════════════════════════════════════════

# @app.post("/chat")
# async def chat(message: str):
#     """
#     Chatbot trả lời câu hỏi về áo dài
#     """
#     qa_col = db["qa_data"]
#     all_qa = await qa_col.find({}).to_list(length=20000)

#     result = chatbot.answer_question(message, all_qa)
    
#     # Cơ chế TỰ HỌC (Auto-learning): Nếu câu trả lời sinh ra từ Gemini Fallback
#     # Chúng ta sẽ lưu bản ghi Q&A mới này trực tiếp vào MongoDB qa_data
#     if result.get("source") == "gemini_learned" and "new_doc" in result:
#         new_doc = result["new_doc"]
#         new_doc["_id"] = f"qa_learned_{len(all_qa)}"
#         try:
#             await qa_col.insert_one(new_doc)
#             print(f"💡 [Auto-Learning] Đã tự học và lưu câu hỏi mới vào DB: '{message}'")
#         except Exception as e:
#             print(f"⚠️ [Auto-Learning] Không thể lưu câu hỏi mới vào DB: {e}")
            
#     # Xóa trường new_doc trước khi gửi về client để giữ cho payload gọn gàng
#     result.pop("new_doc", None)
#     return result

async def _get_recommended_products(answer_text: str) -> tuple[str, list[dict]]:
    """
    Parses [RECOMMENDED_IDS: ...] from answer_text, fetches full product details,
    and returns (cleaned_answer_text, product_list).
    """
    import re
    from bson import ObjectId
    if not answer_text:
        return "", []
        
    match = re.search(r'\[RECOMMENDED_IDS:\s*(.*?)\]', answer_text, re.IGNORECASE)
    if not match:
        return answer_text, []
    
    id_str = match.group(1)
    cleaned_text = re.sub(r'\[RECOMMENDED_IDS:\s*.*?\]', '', answer_text, flags=re.IGNORECASE).strip()
    
    ids = [i.strip() for i in id_str.split(",") if i.strip()]
    if not ids:
        return cleaned_text, []
    
    try:
        object_ids = []
        for i in ids:
            try:
                object_ids.append(ObjectId(i))
            except Exception:
                pass
                
        query = {"$or": [{"_id": {"$in": object_ids}}, {"_id": {"$in": ids}}]} if object_ids else {"_id": {"$in": ids}}
        products = await products_col.find(query).to_list(length=10)
        
        serialized_products = []
        for p in products:
            p_dict = dict(p)
            p_dict["_id"] = str(p_dict["_id"])
            p_dict.pop("providerId", None)
            p_dict.pop("categoryId", None)
            p_dict.pop("createdAt", None)
            p_dict.pop("updatedAt", None)
            serialized_products.append(p_dict)
            
        return cleaned_text, serialized_products
    except Exception as e:
        print(f"[RecommendedProducts Error] {e}")
        return cleaned_text, []


_SESSION_SLOTS: dict[str, dict] = {}
_SESSION_TTL_SECONDS = 1800
_SESSION_MAX_TURNS = 20
_SESSION_TTL_INDEX_READY = False
_FEEDBACK_TTL_SECONDS = 60 * 24 * 3600  # 60 days
_FEEDBACK_TTL_INDEX_READY = False
_WINDOW_SECONDS = 3600  # 1 hour rolling metrics window

_METRICS_COUNTERS: dict[str, int] = {
    "total_turns": 0,
    "guardrail_triggered": 0,
    "hallucinated_id_blocked": 0,
    "polish_timeout": 0,
    "polish_validation_fallback": 0,
    "contradiction_detected": 0,
    "gemini_error": 0,
    "gemini_calls": 0,
    "total_prompt_tokens": 0,
    "total_output_tokens": 0,
}

_ROLLING_TURN_EVENTS: list[dict] = []
_ROLLING_FEEDBACK_EVENTS: list[dict] = []


def _record_turn_event(*flags: str) -> None:
    import time
    now = time.time()
    cutoff = now - _WINDOW_SECONDS
    while _ROLLING_TURN_EVENTS and _ROLLING_TURN_EVENTS[0]["ts"] < cutoff:
        _ROLLING_TURN_EVENTS.pop(0)
    _ROLLING_TURN_EVENTS.append({"ts": now, "flags": {f for f in flags if f}})


def _add_flag_to_latest_turn(flag: str) -> None:
    if _ROLLING_TURN_EVENTS:
        _ROLLING_TURN_EVENTS[-1]["flags"].add(flag)


def _record_feedback_event(rating: str, reason: str = "") -> None:
    import time
    now = time.time()
    cutoff = now - _WINDOW_SECONDS
    while _ROLLING_FEEDBACK_EVENTS and _ROLLING_FEEDBACK_EVENTS[0]["ts"] < cutoff:
        _ROLLING_FEEDBACK_EVENTS.pop(0)
    _ROLLING_FEEDBACK_EVENTS.append({"ts": now, "rating": rating, "reason": reason})


def _compute_window_metrics() -> dict:
    import time
    cutoff = time.time() - _WINDOW_SECONDS
    while _ROLLING_TURN_EVENTS and _ROLLING_TURN_EVENTS[0]["ts"] < cutoff:
        _ROLLING_TURN_EVENTS.pop(0)
    while _ROLLING_FEEDBACK_EVENTS and _ROLLING_FEEDBACK_EVENTS[0]["ts"] < cutoff:
        _ROLLING_FEEDBACK_EVENTS.pop(0)

    turns_1h = len(_ROLLING_TURN_EVENTS)
    halluc_1h = sum(1 for e in _ROLLING_TURN_EVENTS if "hallucinated_id_blocked" in e["flags"])
    contra_1h = sum(1 for e in _ROLLING_TURN_EVENTS if "contradiction_detected" in e["flags"])
    polish_fb_1h = sum(1 for e in _ROLLING_TURN_EVENTS if "polish_validation_fallback" in e["flags"])

    fb_1h = len(_ROLLING_FEEDBACK_EVENTS)
    down_1h = sum(1 for f in _ROLLING_FEEDBACK_EVENTS if f["rating"] == "down")
    wrong_info_down_1h = sum(
        1 for f in _ROLLING_FEEDBACK_EVENTS if f["rating"] == "down" and f.get("reason") == "wrong_info"
    )

    def _pct(num: int, den: int) -> float:
        return round((num * 100.0) / den, 2) if den > 0 else 0.0

    halluc_rate = _pct(halluc_1h, turns_1h)
    contra_rate = _pct(contra_1h, turns_1h)
    polish_rate = _pct(polish_fb_1h, turns_1h)
    wrong_info_rate = _pct(wrong_info_down_1h, max(turns_1h, fb_1h))

    review_alerts = [
        name
        for name, val in (
            ("hallucinated_id_blocked_rate_1h", halluc_rate),
            ("contradiction_detected_rate_1h", contra_rate),
            ("polish_validation_fallback_rate_1h", polish_rate),
        )
        if val > 2.0
    ]

    return {
        "window_seconds": _WINDOW_SECONDS,
        "turns_1h": turns_1h,
        "hallucinated_id_blocked_1h": halluc_1h,
        "contradiction_detected_1h": contra_1h,
        "polish_validation_fallback_1h": polish_fb_1h,
        "hallucinated_id_blocked_rate_1h": halluc_rate,
        "contradiction_detected_rate_1h": contra_rate,
        "polish_validation_fallback_rate_1h": polish_rate,
        "feedback_total_1h": fb_1h,
        "downvotes_1h": down_1h,
        "wrong_info_downvotes_1h": wrong_info_down_1h,
        "wrong_info_downvote_rate_1h": wrong_info_rate,
        "review_threshold_pct": 2.0,
        "review_alerts": review_alerts,
        "immediate_disable_triggered": wrong_info_rate > 2.0,
    }


class ChatFeedbackRequest(BaseModel):
    turn_id: str
    rating: str  # "up" | "down"
    reason: str | None = None  # "wrong_info" | "tone" | "other"
    source: str | None = None
    category: str | None = None
    consent_send_content: bool = False
    question: str | None = None
    answer: str | None = None


async def _ensure_session_ttl_index() -> None:
    global _SESSION_TTL_INDEX_READY
    if _SESSION_TTL_INDEX_READY:
        return
    try:
        await chat_sessions_col.create_index("updatedAt", expireAfterSeconds=_SESSION_TTL_SECONDS)
        _SESSION_TTL_INDEX_READY = True
    except Exception:
        pass


async def _ensure_feedback_ttl_index() -> None:
    global _FEEDBACK_TTL_INDEX_READY
    if _FEEDBACK_TTL_INDEX_READY:
        return
    try:
        await chat_feedback_col.create_index("createdAt", expireAfterSeconds=_FEEDBACK_TTL_SECONDS)
        _FEEDBACK_TTL_INDEX_READY = True
    except Exception:
        pass


async def _update_session_context(session_id: str | None, updates: dict) -> None:
    from datetime import datetime, timezone
    if not session_id or not updates:
        return
    try:
        await _ensure_session_ttl_index()
        doc = await chat_sessions_col.find_one({"_id": session_id})
        slots = dict((doc or {}).get("slots") or {})
        slots.update(updates)
        await chat_sessions_col.update_one(
            {"_id": session_id},
            {"$set": {"slots": slots, "updatedAt": datetime.now(timezone.utc)}},
            upsert=True,
        )
    except Exception:
        mem = dict(_SESSION_SLOTS.get(session_id, {}))
        mem.update(updates)
        _SESSION_SLOTS[session_id] = mem


async def _merge_session_slots(session_id: str | None, intent_info: dict, raw_message: str = "") -> dict:
    import re
    import time
    from datetime import datetime, timezone

    if not session_id:
        return intent_info

    prev: dict = {}
    prev_turns = 0
    try:
        await _ensure_session_ttl_index()
        doc = await chat_sessions_col.find_one({"_id": session_id})
        if doc:
            prev = doc.get("slots") or {}
            prev_turns = int(doc.get("turn_count") or 0)
    except Exception:
        now = time.monotonic()
        expired = [k for k, v in _SESSION_SLOTS.items() if now - v.get("_ts", 0) > _SESSION_TTL_SECONDS]
        for k in expired:
            _SESSION_SLOTS.pop(k, None)
        mem = _SESSION_SLOTS.get(session_id, {})
        prev = mem
        prev_turns = int(mem.get("_turns", 0))

    if prev_turns >= _SESSION_MAX_TURNS:
        prev = {}
        prev_turns = 0

    merged = dict(intent_info)
    low_msg = (raw_message or "").lower().strip()
    has_date_token = bool(re.search(r"\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?\b", low_msg))
    is_confirm_token = bool(re.search(r"\b(đúng rồi|xác nhận|ok|đúng ngày|chính xác)\b", low_msg))

    if prev and (prev.get("pending_rental_from") or prev.get("pending_availability_range")) and (has_date_token or is_confirm_token):
        merged["route"] = "availability_check"

    if prev and merged["route"] == "faq_policy" and any(
        merged.get(s) is not None for s in ("material", "color", "size", "max_price", "occasion", "style_keyword")
    ):
        merged["route"] = "product_search"

    # Carry forward context slots + last recommended products + pending availability slots
    if prev:
        merged["last_product_ids"] = prev.get("last_product_ids") or []
        merged["pending_rental_from"] = prev.get("pending_rental_from")
        merged["pending_availability_range"] = prev.get("pending_availability_range")

    if merged["route"] in ("product_search", "availability_check"):
        for slot in ("occasion", "color", "material", "size", "max_price", "style_keyword"):
            if merged.get(slot) is None and prev.get(slot) is not None:
                merged[slot] = prev[slot]
        if merged.get("gender") == "unknown" and prev.get("gender") not in (None, "unknown"):
            merged["gender"] = prev["gender"]
            merged["explicit_demographic"] = prev.get("explicit_demographic", merged.get("explicit_demographic"))

        slots_to_save = {
            s: merged.get(s)
            for s in (
                "occasion", "color", "material", "size", "max_price",
                "style_keyword", "gender", "explicit_demographic",
                "last_product_ids", "pending_rental_from", "pending_availability_range",
            )
        }
        try:
            await chat_sessions_col.replace_one(
                {"_id": session_id},
                {
                    "_id": session_id,
                    "slots": slots_to_save,
                    "turn_count": prev_turns + 1,
                    "updatedAt": datetime.now(timezone.utc),
                },
                upsert=True,
            )
        except Exception:
            _SESSION_SLOTS[session_id] = {**slots_to_save, "_ts": time.monotonic(), "_turns": prev_turns + 1}

    return merged


async def _polish_with_timeout(draft: str, question: str, products: list | None = None, allow_honorific: bool = False, timeout_sec: float = 6.5) -> str:
    import asyncio
    try:
        polished, usage = await asyncio.wait_for(
            asyncio.to_thread(
                chatbot.polish_answer_v2,
                draft,
                question,
                products,
                allow_honorific,
            ),
            timeout=timeout_sec,
        )
        _METRICS_COUNTERS["gemini_calls"] += 1
        _METRICS_COUNTERS["total_prompt_tokens"] += int(usage.get("prompt_tokens") or 0)
        _METRICS_COUNTERS["total_output_tokens"] += int(usage.get("output_tokens") or 0)
        if usage.get("error"):
            _METRICS_COUNTERS["gemini_error"] += 1
        return polished or draft
    except asyncio.TimeoutError:
        _METRICS_COUNTERS["polish_timeout"] += 1
        return draft
    except Exception:
        _METRICS_COUNTERS["gemini_error"] += 1
        return draft


async def _chat_v2(message: str, product_id: str | None = None, session_id: str | None = None) -> dict:
    import logging
    import re
    import time
    import uuid
    from bson import ObjectId
    from chatbot.normalization import create_normalized_doc

    t_start = time.perf_counter()
    turn_id = uuid.uuid4().hex[:16]
    chat_logger = logging.getLogger("tago.chatbot.v2")
    _METRICS_COUNTERS["total_turns"] += 1
    _record_turn_event()

    def _finish(payload: dict, intent_label: str) -> dict:
        latency_ms = int((time.perf_counter() - t_start) * 1000)
        prod_ids = [p.get("id") or p.get("_id") for p in (payload.get("recommended_products") or [])]
        chat_logger.info(
            "[CHAT_LOG] v2=True turn_id=%s intent=%s source=%s product_ids=%s latency_ms=%d",
            turn_id,
            intent_label,
            payload.get("source"),
            prod_ids,
            latency_ms,
        )
        payload["turn_id"] = turn_id
        payload["latency_ms"] = latency_ms
        return payload

    clean_msg = (message or "").strip()
    if not clean_msg or len(clean_msg) < 2:
        return _finish({
            "question": message,
            "answer": "Bạn vui lòng nhắn câu hỏi cụ thể hơn một chút để mình hỗ trợ nhé.",
            "found": False,
            "confidence": 0.0,
            "source": "validation_v2",
            "category": "general",
            "age_range_used": "age_unspecified",
            "gender_used": "unknown",
            "recommended_products": [],
            "quick_replies": ["Tìm áo dài đi đám cưới", "Xem bảng giá thuê", "Danh sách cửa hàng"],
            "chatbot_v2": True,
        }, "invalid")

    if len(clean_msg) > 500:
        return _finish({
            "question": message[:500],
            "answer": "Tin nhắn hơi dài (tối đa 500 ký tự). Bạn vui lòng tóm tắt ngắn gọn nhu cầu thuê áo dài để mình hỗ trợ nhanh nhất nhé.",
            "found": False,
            "confidence": 0.0,
            "source": "validation_v2",
            "category": "length_limit",
            "age_range_used": "age_unspecified",
            "gender_used": "unknown",
            "recommended_products": [],
            "quick_replies": ["Tìm áo dài đi đám cưới", "Xem bảng giá thuê", "Danh sách cửa hàng"],
            "chatbot_v2": True,
        }, "too_long")

    # Safety & off-topic guardrail BEFORE KB / Product search / Gemini
    guardrail_hit = check_safety_guardrail_v2(clean_msg)
    if guardrail_hit:
        _METRICS_COUNTERS["guardrail_triggered"] += 1
        return _finish({
            "question": message,
            "answer": guardrail_hit["answer"],
            "found": True,
            "matched_question": "Safety Guardrail V2",
            "category": guardrail_hit["category"],
            "confidence": 0.99,
            "source": "guardrail_v2",
            "age_range_used": "age_unspecified",
            "gender_used": "unknown",
            "recommended_products": [],
            "quick_replies": ["Tìm áo dài đi đám cưới", "Xem bảng giá thuê", "Danh sách cửa hàng"],
            "chatbot_v2": True,
        }, guardrail_hit["category"])

    context_product = None
    if product_id:
        try:
            context_product = await products_col.find_one({"_id": ObjectId(product_id)})
        except Exception:
            context_product = None

    if re.search(r"^\s*gửi ảnh mẫu\s*$", clean_msg, re.IGNORECASE):
        return _finish({
            "question": message,
            "answer": "Bạn hãy bấm vào biểu tượng hình ảnh ở góc dưới khung chat để tải ảnh mẫu áo dài lên, mình sẽ phân tích kiểu dáng và tìm sản phẩm tương đồng giúp bạn nhé.",
            "found": True,
            "matched_question": "Image Upload Guide V2",
            "category": "image_guidance",
            "confidence": 0.95,
            "source": "guidance_v2",
            "age_range_used": "age_unspecified",
            "gender_used": "unknown",
            "recommended_products": [],
            "quick_replies": ["Tìm áo dài đi đám cưới", "Xem bảng giá thuê", "Danh sách cửa hàng"],
            "chatbot_v2": True,
        }, "image_guidance")

    intent_info = await _merge_session_slots(session_id, classify_intent_v2(clean_msg), clean_msg)
    route = intent_info["route"]
    u_age = intent_info["age_range"]
    u_gender = intent_info["gender"]

    # Route 0: Date / calendar availability check
    if route == "availability_check":
        if not is_availability_v2_enabled():
            ans = (
                "Hiện tại chatbot chưa hỗ trợ kiểm tra lịch thuê còn trống theo ngày theo thời gian thực. "
                "Bạn vui lòng mở trang chi tiết sản phẩm để chọn ngày thuê và xem lịch trống trực tiếp, hoặc nhắn cửa hàng để xác nhận nhé."
            )
            return _finish({
                "question": message,
                "answer": strip_markdown(ans),
                "found": True,
                "matched_question": "Availability Honest Gap V2",
                "category": "availability",
                "confidence": 0.95,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Xem danh sách cửa hàng", "Tìm mẫu áo dài khác"],
                "chatbot_v2": True,
            }, route)

        import asyncio
        from chatbot.tools_v2 import load_exclusions

        exclusions = load_exclusions()
        candidate_pids: list[str] = []
        if product_id and str(product_id) not in exclusions["product_ids"]:
            candidate_pids = [str(product_id)]
        elif intent_info.get("last_product_ids"):
            candidate_pids = [
                str(pid)
                for pid in intent_info["last_product_ids"]
                if str(pid) not in exclusions["product_ids"]
            ][:3]

        # Also check if user mentioned an exact product name from DB
        if not candidate_pids:
            all_active_prods = await products_col.find(
                {"status": "ACTIVE", "moderationStatus": "APPROVED"}
            ).to_list(length=200)
            msg_low = clean_msg.lower()
            for p_doc in all_active_prods:
                pid_s = str(p_doc.get("_id"))
                pname = str(p_doc.get("name") or "").strip()
                if (
                    pid_s not in exclusions["product_ids"]
                    and str(p_doc.get("providerId") or "") not in exclusions["provider_ids"]
                    and len(pname) >= 6
                    and pname.lower() in msg_low
                ):
                    candidate_pids.append(pid_s)
            candidate_pids = candidate_pids[:3]

        if not candidate_pids:
            return _finish({
                "question": message,
                "answer": (
                    "Bạn vui lòng chọn hoặc hỏi về một mẫu áo dài cụ thể trước (tối đa 3 mẫu) "
                    "để mình kiểm tra lịch trống theo ngày giúp bạn nhé."
                ),
                "found": True,
                "matched_question": "Availability Need Product V2",
                "category": "availability",
                "confidence": 0.93,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Tìm áo dài đi đám cưới", "Tìm áo dài lễ hội", "Xem danh sách cửa hàng"],
                "chatbot_v2": True,
            }, route)

        # Resolve dates strictly (never guess rental_to)
        prev_range = intent_info.get("pending_availability_range")
        prev_from = intent_info.get("pending_rental_from")
        is_confirm_msg = bool(re.search(r"\b(đúng rồi|xác nhận|ok|đúng ngày|chính xác)\b", clean_msg.lower()))

        if prev_range and is_confirm_msg and not re.search(r"\d{1,2}[/-]\d{1,2}", clean_msg):
            parsed = {
                "status": "ready",
                "resolved_from": prev_range["resolved_from"],
                "resolved_to": prev_range["resolved_to"],
                "iso_from": prev_range["iso_from"],
                "iso_to": prev_range["iso_to"],
            }
        else:
            date_input = clean_msg
            if prev_from and len(re.findall(r"\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?\b", clean_msg)) == 1:
                date_input = f"{prev_from} đến {clean_msg}"
            parsed = parse_rental_dates_v2(date_input)

        p_status = parsed.get("status")
        if p_status == "need_dates":
            await _update_session_context(session_id, {"pending_rental_from": None, "pending_availability_range": None})
            return _finish({
                "question": message,
                "answer": "Bạn cho mình biết ngày nhận và ngày trả dự kiến (ví dụ: từ 20/12 đến 22/12) để mình kiểm tra lịch trống chính xác nhé.",
                "found": True,
                "matched_question": "Availability Need Dates V2",
                "category": "availability",
                "confidence": 0.94,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Kiểm tra 20/12 đến 22/12", "Tìm mẫu áo dài khác"],
                "chatbot_v2": True,
            }, route)

        if p_status == "invalid_date":
            return _finish({
                "question": message,
                "answer": f"Ngày {parsed.get('raw', '')} chưa đúng định dạng lịch. Bạn vui lòng nhập lại theo dạng ngày/tháng (ví dụ: 20/12 đến 22/12) nhé.",
                "found": True,
                "matched_question": "Availability Invalid Date V2",
                "category": "availability",
                "confidence": 0.94,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Tìm mẫu áo dài khác"],
                "chatbot_v2": True,
            }, route)

        if p_status == "invalid_range":
            await _update_session_context(session_id, {"pending_rental_from": None, "pending_availability_range": None})
            return _finish({
                "question": message,
                "answer": f"Ngày trả ({parsed['resolved_to']}) đang sớm hơn ngày nhận ({parsed['resolved_from']}). Bạn vui lòng nhập lại khoảng ngày nhận và ngày trả hợp lệ nhé.",
                "found": True,
                "matched_question": "Availability Invalid Range V2",
                "category": "availability",
                "confidence": 0.94,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Tìm mẫu áo dài khác"],
                "chatbot_v2": True,
            }, route)

        if p_status == "past_date":
            await _update_session_context(session_id, {"pending_rental_from": None, "pending_availability_range": None})
            return _finish({
                "question": message,
                "answer": "Ngày bạn hỏi đã qua so với hôm nay nên hệ thống không hỗ trợ đặt hoặc kiểm tra lịch cho ngày trong quá khứ. Bạn vui lòng chọn ngày từ hôm nay trở đi giúp mình nhé.",
                "found": True,
                "matched_question": "Availability Past Date V2",
                "category": "availability",
                "confidence": 0.95,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Tìm mẫu áo dài khác"],
                "chatbot_v2": True,
            }, route)

        if p_status == "need_return_date":
            await _update_session_context(
                session_id,
                {"pending_rental_from": parsed["resolved_from"], "pending_availability_range": None},
            )
            amb_note = (
                f" (mình tạm hiểu là ngày {parsed['resolved_from']})"
                if parsed.get("is_ambiguous")
                else f" ({parsed['resolved_from']})"
            )
            return _finish({
                "question": message,
                "answer": (
                    f"Bạn dự kiến thuê từ ngày{amb_note} đến ngày nào ạ? "
                    "Mình cần đủ cả ngày nhận và ngày trả (chứ không tự đoán số ngày thuê) để kiểm tra lịch trống chính xác nhé."
                ),
                "found": True,
                "matched_question": "Availability Need Return Date V2",
                "category": "availability",
                "confidence": 0.94,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Thuê đến ngày hôm sau", "Thuê 3 ngày"],
                "chatbot_v2": True,
            }, route)

        if p_status == "need_confirm_ambiguous":
            await _update_session_context(
                session_id,
                {"pending_rental_from": None, "pending_availability_range": parsed},
            )
            return _finish({
                "question": message,
                "answer": (
                    f"Bạn muốn kiểm tra lịch từ ngày {parsed['resolved_from']} đến {parsed['resolved_to']} phải không ạ? "
                    "Nếu đúng, bạn nhắn 'đúng rồi' hoặc ghi rõ năm (ví dụ dd/mm/yyyy) để mình kiểm tra ngay nhé."
                ),
                "found": True,
                "matched_question": "Availability Ambiguous Date Confirm V2",
                "category": "availability",
                "confidence": 0.94,
                "source": "availability_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Đúng rồi", "Nhập lại ngày"],
                "chatbot_v2": True,
            }, route)

        # Ready: call NestJS ProductAvailabilityService summary endpoint (single source of truth)
        await _update_session_context(session_id, {"pending_rental_from": None, "pending_availability_range": None})
        vi_to_en_color = {
            "đỏ": "RED",
            "trắng": "WHITE",
            "đen": "BLACK",
            "hồng": "PINK",
            "xanh": "BLUE",
            "vàng": "GOLD",
            "tím": "PURPLE",
        }
        color_arg = vi_to_en_color.get(intent_info.get("color") or "")
        size_arg = intent_info.get("size")

        lines = []
        matched_cards = []
        prod_docs_map = {}
        try:
            obj_ids = [ObjectId(pid) for pid in candidate_pids if ObjectId.is_valid(pid)]
            if obj_ids:
                docs = await products_col.find({"_id": {"$in": obj_ids}}).to_list(length=3)
                prod_docs_map = {str(d["_id"]): d for d in docs}
        except Exception:
            prod_docs_map = {}

        for pid in candidate_pids[:3]:
            p_doc = prod_docs_map.get(pid, {})
            pname = str(p_doc.get("name") or f"Sản phẩm {pid}")
            link_path = f"/rentals/{pid}"
            try:
                summary = await asyncio.to_thread(
                    fetch_backend_availability_summary,
                    pid,
                    parsed["iso_from"],
                    parsed["iso_to"],
                    size_arg,
                    color_arg,
                )
                st = summary.get("status")
                if st == "AVAILABLE":
                    lines.append(
                        f"- {pname}: Còn lịch trống từ {parsed['resolved_from']} đến {parsed['resolved_to']} (xem chi tiết: {link_path})."
                    )
                elif st == "UNAVAILABLE":
                    reason = summary.get("reason") or ""
                    extra = " (vướng ngày nghỉ shop hoặc ngày giặt ủi)" if reason in ("OFF_DAY", "NON_WORKING_DAY") else ""
                    lines.append(
                        f"- {pname}: Hết lịch{extra} từ {parsed['resolved_from']} đến {parsed['resolved_to']} (xem chi tiết: {link_path})."
                    )
                elif st == "NO_SCHEDULE":
                    lines.append(
                        f"- {pname}: Chưa có lịch làm việc của cửa hàng trên hệ thống nên chưa thể kiểm tra lịch tự động (xem chi tiết: {link_path})."
                    )
                elif st == "NO_INVENTORY":
                    lines.append(
                        f"- {pname}: Chưa có dữ liệu tồn kho trên hệ thống nên chưa thể kiểm tra lịch tự động (xem chi tiết: {link_path})."
                    )
                else:
                    lines.append(
                        f"- {pname}: Hiện chưa xác định được lịch trống tự động, bạn xem trực tiếp tại {link_path} nhé."
                    )
            except Exception:
                lines.append(
                    f"- {pname}: Hiện chưa kết nối được dữ liệu lịch trống, bạn vui lòng kiểm tra trực tiếp tại {link_path} nhé."
                )

            if p_doc:
                prov = await providers_col.find_one({"_id": p_doc.get("providerId")})
                matched_cards.append({
                    "id": pid,
                    "_id": pid,
                    "name": pname,
                    "basePrice": int(p_doc.get("basePrice") or 0),
                    "depositAmount": int(p_doc.get("depositAmount") or 0),
                    "images": p_doc.get("images") or [],
                    "storeName": (prov or {}).get("storeName") or "Đối tác TàGo",
                    "rentalUrl": link_path,
                })

        final_ans = (
            f"Kết quả kiểm tra lịch thuê từ {parsed['resolved_from']} đến {parsed['resolved_to']}:\n"
            + "\n".join(lines)
            + "\nLưu ý: lịch trống tại thời điểm kiểm tra và chỉ giữ chỗ khi đặt cọc."
        )
        return _finish({
            "question": message,
            "answer": strip_markdown(final_ans),
            "found": True,
            "matched_question": "Availability Summary V2",
            "category": "availability",
            "confidence": 0.96,
            "source": "availability_v2",
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": matched_cards,
            "quick_replies": ["Tìm mẫu áo dài khác", "Chính sách đặt cọc"],
            "chatbot_v2": True,
        }, route)

    # Route 1: Store info (address, opening hours, phone from providers + provider_schedules)
    if route == "store_info":
        target_prov_id = str(context_product["providerId"]) if context_product and context_product.get("providerId") else None
        stores = await get_store_info_v2(
            providers_col,
            provider_schedules_col,
            products_col=products_col,
            provider_id=target_prov_id,
        )
        if not stores:
            ans = "Hiện hệ thống chưa tìm thấy cửa hàng đối tác đang hoạt động. Bạn thử lại sau nhé."
        else:
            lines = ["TàGo hiện kết nối nhiều cửa hàng đối tác riêng, mỗi cửa hàng có địa chỉ và lịch hoạt động riêng:"]
            for idx, st in enumerate(stores[:5], 1):
                phone_part = f" | SĐT: {st['phone']}" if st.get("phone") else ""
                lines.append(f"{idx}. {st['storeName']}: {st['address']} | Giờ mở cửa: {st['workingHours']}{phone_part}")
            lines.append("Bạn cho mình biết bạn quan tâm cửa hàng hoặc mẫu áo dài nào để mình gửi thông tin chi tiết nhé.")
            ans = "\n".join(lines)
        return _finish({
            "question": message,
            "answer": strip_markdown(ans),
            "found": True,
            "matched_question": "Store Info V2",
            "category": "store_info",
            "confidence": 0.95,
            "source": "store_info_v2",
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": [],
            "quick_replies": ["Xem mẫu áo dài cưới", "Xem bảng giá thuê", "Tư vấn size"],
            "chatbot_v2": True,
        }, route)

    # Route 2: Size advice (product sizeChart if in context, else general reference chart)
    if route == "size_advice":
        size_res = recommend_size_v2(
            intent_info.get("height_cm"),
            intent_info.get("weight_kg"),
            u_gender,
            product_doc=context_product,
        )
        return _finish({
            "question": message,
            "answer": strip_markdown(size_res["message"]),
            "found": True,
            "matched_question": "Size Recommendation V2",
            "category": "size_guidance",
            "size_source": size_res.get("size_source"),
            "confidence": 0.92,
            "source": "size_tool_v2",
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": [],
            "quick_replies": ["Tìm mẫu đúng size này", "Chính sách thử đồ", "Xem bảng giá thuê"],
            "chatbot_v2": True,
        }, route)

    # Route 3: Product search (build deterministic draft + cards FIRST, polish with Gemini <= 6.5s)
    if route == "product_search":
        search_res = await search_products_v2(products_col, providers_col, intent_info, limit=3)
        exact = search_res["exact_matches"]
        closest = search_res["closest_matches"]
        all_valid = search_res["all_valid_products"]

        # Item 4: Pricing queries
        if intent_info.get("is_price_query"):
            if intent_info.get("is_cheapest_query"):
                cheapest_sorted = sorted(all_valid, key=lambda x: x["basePrice"])[:3]
                min_p = cheapest_sorted[0]["basePrice"] if cheapest_sorted else 0
                ans_text = (
                    f"Mẫu hợp lệ có giá thuê thấp nhất hiện tại là {min_p:,}đ/ngày. "
                    "Bạn xem các mẫu giá thấp nhất bên dưới nhé, hoặc cho mình biết dịp mặc để mình lọc sát hơn."
                )
                await _update_session_context(
                    session_id,
                    {"last_product_ids": [str(p.get("id") or p.get("_id")) for p in cheapest_sorted[:3]]},
                )
                return _finish({
                    "question": message,
                    "answer": strip_markdown(ans_text),
                    "found": True,
                    "matched_question": "Product Cheapest Pricing V2",
                    "category": "pricing",
                    "confidence": 0.95,
                    "source": "product_search_v2",
                    "age_range_used": u_age,
                    "gender_used": u_gender,
                    "recommended_products": cheapest_sorted,
                    "quick_replies": ["Áo dài đi đám cưới", "Áo dài mặc Tết", "Chính sách đặt cọc"],
                    "chatbot_v2": True,
                }, "price_cheapest")

            if intent_info.get("style_keyword") or intent_info.get("occasion") or intent_info.get("color"):
                if exact:
                    prices_m = sorted(p["basePrice"] for p in exact)
                    if len(prices_m) == 1:
                        ans_text = (
                            f"Mẫu {exact[0]['name']} tại {exact[0]['storeName']} hiện có giá thuê "
                            f"{prices_m[0]:,}đ/ngày (tiền cọc {exact[0]['depositAmount']:,}đ)."
                        )
                    else:
                        ans_text = (
                            f"Các mẫu phù hợp hiện có giá thuê từ {prices_m[0]:,}đ đến {prices_m[-1]:,}đ/ngày "
                            "(tiền cọc tùy từng mẫu). Bạn xem chi tiết bên dưới nhé."
                        )
                    await _update_session_context(
                        session_id,
                        {"last_product_ids": [str(p.get("id") or p.get("_id")) for p in exact[:3]]},
                    )
                    return _finish({
                        "question": message,
                        "answer": strip_markdown(ans_text),
                        "found": True,
                        "matched_question": "Product Specific Pricing V2",
                        "category": "pricing",
                        "confidence": 0.95,
                        "source": "product_search_v2",
                        "age_range_used": u_age,
                        "gender_used": u_gender,
                        "recommended_products": exact[:3],
                        "quick_replies": ["Tìm mẫu tương tự", "Tư vấn size", "Chính sách đặt cọc"],
                        "chatbot_v2": True,
                    }, "price_specific")

            q25_p = search_res["q25_price"]
            q75_p = search_res["q75_price"]
            pop_prods = search_res["popular_products"][:3]
            ans_lines = [
                f"Giá thuê áo dài phổ biến (nhóm 25%-75% mẫu trên hệ thống) hiện dao động khoảng {q25_p:,}đ đến {q75_p:,}đ/ngày, tiền cọc tùy từng cửa hàng và sản phẩm.",
                "Bạn cho mình biết dịp mặc và ngân sách dự kiến để mình gợi ý mẫu phù hợp nhất, hoặc tham khảo 3 mẫu phổ biến bên dưới nhé.",
            ]
            await _update_session_context(
                session_id,
                {"last_product_ids": [str(p.get("id") or p.get("_id")) for p in pop_prods[:3]]},
            )
            return _finish({
                "question": message,
                "answer": strip_markdown("\n".join(ans_lines)),
                "found": True,
                "matched_question": "Product Pricing V2",
                "category": "pricing",
                "confidence": 0.95,
                "source": "product_search_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": pop_prods,
                "quick_replies": ["Tìm mẫu dưới 200k", "Áo dài đi đám cưới", "Chính sách đặt cọc"],
                "chatbot_v2": True,
            }, "price_popular")

        # Item 3: ONLY hide cards when user explicitly asked for male or couple AND no tagged match exists
        if (u_gender == "male" or intent_info.get("is_couple")) and not exact:
            if u_gender == "male" and u_age == "senior":
                gap_msg = (
                    "Hiện mình chưa tìm thấy mẫu áo dài nam cho người lớn tuổi phù hợp trong danh mục hiện tại. "
                    "Bạn có thể xem danh sách cửa hàng đối tác để hỏi trực tiếp shop, hoặc xem các mẫu áo dài theo dịp cưới chung nhé."
                )
            elif u_gender == "male":
                gap_msg = (
                    "Hiện mình chưa tìm thấy mẫu áo dài riêng cho nam phù hợp trong danh mục hiện tại. "
                    "Bạn có thể xem danh sách cửa hàng đối tác để hỏi trực tiếp shop hoặc xem các mẫu áo dài theo dịp chung nhé."
                )
            else:
                gap_msg = (
                    "Hiện mình chưa tìm thấy mẫu áo dài cặp đôi phù hợp trong danh mục hiện tại. "
                    "Bạn có thể xem danh sách cửa hàng đối tác để hỏi trực tiếp hoặc xem các mẫu áo dài cưới chung nhé."
                )
            return _finish({
                "question": message,
                "answer": strip_markdown(gap_msg),
                "found": True,
                "matched_question": "Product Search Honest Demographic Gap V2",
                "category": "product_recommendation",
                "confidence": 0.92,
                "source": "product_search_v2",
                "age_range_used": u_age,
                "gender_used": u_gender,
                "recommended_products": [],
                "quick_replies": ["Xem danh sách cửa hàng", "Xem mẫu áo dài cưới", "Xem mẫu áo dài truyền thống"],
                "chatbot_v2": True,
            }, "product_search_demographic_gap")

        # Build deterministic DB candidates + draft FIRST (never pad < 3 occasion matches with wrong-occasion items)
        if exact:
            final_prods = exact[:3]
            prod_brief = "; ".join(f"{p['name']} ({p['storeName']}, {p['basePrice']:,}đ/ngày)" for p in final_prods)
            if u_age in ("senior", "middle_aged"):
                draft = (
                    f"Để chọn trang phục phù hợp cho mẹ hoặc người lớn tuổi, bạn có thể tham khảo {len(final_prods)} mẫu áo dài truyền thống "
                    f"thanh lịch bên dưới: {prod_brief}, và nhắn trực tiếp cửa hàng để được tư vấn phom dáng vừa vặn nhất nhé."
                )
            else:
                count_note = (
                    f"Hiện chỉ có {len(final_prods)} mẫu phù hợp với tiêu chí bạn chọn"
                    if len(final_prods) < 3 and (intent_info.get("occasion") or intent_info.get("color") or intent_info.get("max_price") or intent_info.get("size"))
                    else f"Với nhu cầu của bạn, mình gợi ý {len(final_prods)} mẫu phù hợp"
                )
                clarify = (
                    "Bạn cho mình biết thêm mẫu này mặc cho nam hay nữ và size bạn cần thuê để mình lọc sát hơn nhé."
                    if u_gender == "unknown"
                    else "Bạn cho mình biết thêm size bạn mặc và ngày dự kiến thuê để mình tư vấn kỹ hơn nhé."
                )
                draft = f"{count_note}: {prod_brief}. {clarify}"
        else:
            req_occ = intent_info.get("occasion")
            same_occ_closest = [
                p for p in closest
                if not req_occ or req_occ.lower() in [str(o).lower() for o in (p.get("occasions") or [])]
            ]
            final_prods = same_occ_closest[:3]
            if not final_prods:
                return _finish({
                    "question": message,
                    "answer": "Hiện tại mình chưa tìm thấy mẫu nào trong danh mục phù hợp với tiêu chí này. Bạn thử chọn dịp mặc hoặc màu sắc khác, hoặc xem danh sách cửa hàng đối tác để được tư vấn thêm nhé.",
                    "found": True,
                    "matched_question": "Product Search Empty V2",
                    "category": "product_recommendation",
                    "confidence": 0.9,
                    "source": "product_search_v2",
                    "age_range_used": u_age,
                    "gender_used": u_gender,
                    "recommended_products": [],
                    "quick_replies": ["Xem danh sách cửa hàng", "Xem mẫu áo dài cưới", "Xem bảng giá thuê"],
                    "chatbot_v2": True,
                }, "product_search_empty")
            prod_brief = "; ".join(f"{p['name']} ({p['storeName']}, {p['basePrice']:,}đ/ngày)" for p in final_prods)
            draft = (
                f"Hiện chưa có mẫu khớp hoàn toàn mọi tiêu chí, đây là {len(final_prods)} mẫu gần nhất cùng dịp để bạn tham khảo: {prod_brief}. "
                "Bạn cho mình biết thêm màu sắc hoặc ngân sách khác nếu muốn lọc lại nhé."
            )

        # Polish draft naturally with Gemini (6.5s timeout), then verify numbers/names/contradictions + strip markdown
        polished = await _polish_with_timeout(
            draft,
            clean_msg,
            products=final_prods,
            allow_honorific=bool(intent_info.get("explicit_demographic")),
            timeout_sec=6.5,
        )
        polished = strip_markdown(polished)
        if not intent_info.get("explicit_demographic"):
            for bad_word in ("ông nội", "ông ngoại", "bà nội", "bà ngoại", "ông", "bà", "anh", "chị"):
                polished = re.sub(rf"(?i)\b{re.escape(bad_word)}\b", "bạn", polished)

        all_db_names = [p.get("name", "") for p in all_valid]
        ok_polish, fail_reason = verify_polished_answer(
            polished, draft, final_prods, clean_msg, all_db_names
        )
        ok_safe, safe_reason = verify_safe_output_v2(polished)
        if not ok_polish or not ok_safe:
            _METRICS_COUNTERS["polish_validation_fallback"] += 1
            _add_flag_to_latest_turn("polish_validation_fallback")
            if "contradicts" in fail_reason:
                _METRICS_COUNTERS["contradiction_detected"] += 1
                _add_flag_to_latest_turn("contradiction_detected")
            polished = strip_markdown(draft)

        await _update_session_context(
            session_id,
            {"last_product_ids": [str(p.get("id") or p.get("_id")) for p in final_prods[:3]]},
        )
        return _finish({
            "question": message,
            "answer": polished,
            "found": True,
            "matched_question": "Product Search V2",
            "category": "product_recommendation",
            "confidence": 0.94,
            "source": "product_search_v2",
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": final_prods,
            "quick_replies": ["Xem thêm mẫu", "Tư vấn size", "Chính sách đặt cọc"],
            "chatbot_v2": True,
        }, route)

    # Route 4: FAQ / Policy (only status in [ACTIVE, active], skip targeted_only when neutral)
    qa_col = db["qa_data"]
    active_qa = await qa_col.find({"status": {"$in": list(ACTIVE_QA_STATUSES)}}).to_list(length=5000)
    similar_qas = search_qa_v2(
        chatbot,
        clean_msg,
        u_age,
        u_gender,
        intent_info["explicit_demographic"],
        active_qa,
        top_k=1,
    )
    if similar_qas and similar_qas[0]["score"] >= 35.0:
        best = similar_qas[0]
        best_qa = best["qa"]
        confidence = min(0.5 + (best["score"] / 100.0), 0.99)
        ans_text = strip_markdown(best_qa.get("answer", ""))
        if best_qa.get("needs_policy_confirmation"):
            ans_text += " Lưu ý: chính sách và mức cọc thực tế có thể thay đổi tùy cửa hàng và từng sản phẩm."
        if context_product and "cọc" in clean_msg.lower() and context_product.get("depositAmount") is not None:
            ans_text = (
                f"Tiền cọc riêng của sản phẩm {context_product.get('name', '')} là "
                f"{int(context_product['depositAmount']):,}đ.\n{ans_text}"
            )
        return _finish({
            "question": message,
            "answer": ans_text,
            "found": True,
            "matched_question": best_qa.get("question_original", ""),
            "category": best_qa.get("category", "faq"),
            "confidence": round(confidence, 2),
            "source": "faq_kb_v2",
            "age_range_matched": best_qa.get("age_range"),
            "gender_matched": best_qa.get("gender"),
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": [],
            "quick_replies": ["Xem mẫu áo dài", "Hỏi về đặt cọc", "Danh sách cửa hàng"],
            "chatbot_v2": True,
        }, route)

    # Fallback: Gemini general advice (6.5s timeout) + save auto-learning as pending_review
    import asyncio
    try:
        gemini_answer = await asyncio.wait_for(
            asyncio.to_thread(chatbot.call_gemini_v2, clean_msg, [], intent_info),
            timeout=6.5,
        )
        if not gemini_answer:
            _METRICS_COUNTERS["gemini_error"] += 1
    except Exception:
        _METRICS_COUNTERS["gemini_error"] += 1
        gemini_answer = ""

    if gemini_answer:
        if re.search(r"\[RECOMMENDED_IDS:\s*[^\]]+\]", gemini_answer, re.IGNORECASE):
            _METRICS_COUNTERS["hallucinated_id_blocked"] += 1
            _add_flag_to_latest_turn("hallucinated_id_blocked")
        gemini_clean = strip_markdown(re.sub(r"\[RECOMMENDED_IDS:\s*.*?\]", "", gemini_answer, flags=re.IGNORECASE).strip())
        if not intent_info.get("explicit_demographic"):
            for bad_word in ("ông nội", "ông ngoại", "bà nội", "bà ngoại", "ông", "bà", "anh", "chị"):
                gemini_clean = re.sub(rf"(?i)\b{re.escape(bad_word)}\b", "bạn", gemini_clean)
        ok_safe_fb, _ = verify_safe_output_v2(gemini_clean)
        if not ok_safe_fb:
            _METRICS_COUNTERS["polish_validation_fallback"] += 1
            _add_flag_to_latest_turn("polish_validation_fallback")
            gemini_clean = ""

    if gemini_answer and gemini_clean:
        new_doc = create_normalized_doc(clean_msg, gemini_clean, source="gemini_learned")
        new_doc["status"] = "pending_review"
        new_doc["_id"] = f"qa_pending_{abs(hash(clean_msg))}"
        try:
            await qa_col.update_one({"_id": new_doc["_id"]}, {"$setOnInsert": new_doc}, upsert=True)
        except Exception as e:
            print(f"[Auto-Learning V2 pending_review Error] {e}")
        return _finish({
            "question": message,
            "answer": gemini_clean,
            "found": True,
            "matched_question": "Gemini Assistant V2",
            "category": new_doc.get("category", "general"),
            "confidence": 0.8,
            "source": "gemini_learned",
            "age_range_used": u_age,
            "gender_used": u_gender,
            "recommended_products": [],
            "quick_replies": ["Xem mẫu áo dài", "Tư vấn size"],
            "chatbot_v2": True,
        }, "gemini_fallback")

    return _finish({
        "question": message,
        "answer": "Mình chưa có thông tin chính xác về câu hỏi này. Bạn có thể hỏi về mẫu áo dài, giá thuê, size hoặc chính sách thuê nhé.",
        "found": False,
        "confidence": 0.0,
        "source": "fallback_v2",
        "age_range_used": u_age,
        "gender_used": u_gender,
        "recommended_products": [],
        "quick_replies": ["Xem mẫu áo dài", "Xem bảng giá thuê", "Danh sách cửa hàng"],
        "chatbot_v2": True,
    }, "fallback_empty")


@app.post("/chat")
async def chat(message: str, product_id: str | None = None, session_id: str | None = None):
    if is_v2_enabled():
        return await _chat_v2(message, product_id=product_id, session_id=session_id)

    from chatbot.normalization import extract_intent

    # Extract age_range, gender, và intent từ user message
    age_info = extract_age_and_range(message)
    user_age_range = age_info["age_range"]
    user_gender = extract_gender(message)
    user_intent = extract_intent(message)

    # 1. Ưu tiên tra cứu cơ sở dữ liệu local QA trước
    # Điều này giúp các câu hỏi nghiệp vụ chuẩn (như thời gian thuê, cọc đồ) 
    # luôn được trả lời chính xác từ DB mà không bị chuyển sang luồng Product RAG.
    qa_col = db["qa_data"]
    all_qa = await qa_col.find({}).to_list(length=20000)

    # Tìm câu tương đồng
    similar_qas = chatbot.search_similar_questions(
        message,
        user_age_range,
        user_gender,
        all_qa,
        top_k=1
    )

    MIN_SCORE_THRESHOLD = 35.0
    recommended_prods = []

    # Nếu tìm thấy câu trả lời khớp tốt trong local QA
    if similar_qas and similar_qas[0]["score"] >= MIN_SCORE_THRESHOLD:
        best_match = similar_qas[0]
        best_qa = best_match["qa"]
        best_score = best_match["score"]
        confidence = min(0.5 + (best_score / 100.0), 0.99)

        return {
            "question": message,
            "answer": best_qa["answer"],
            "found": True,
            "matched_question": best_qa["question_original"],
            "category": best_qa.get("category", "unknown"),
            "confidence": round(confidence, 2),
            "source": best_qa.get("source", "manual"),
            "age_range_matched": best_qa.get("age_range"),
            "gender_matched": best_qa.get("gender"),
            "age_range_used": user_age_range,
            "gender_used": user_gender,
            "recommended_products": []
        }

    # 2. Nếu không khớp câu hỏi local QA -> Kiểm tra xem có phải ý định tìm/thuê sản phẩm không
    PRODUCT_INTENT_KEYWORDS = [
        "thuê", "mua", "muốn", "tìm", "có mẫu", "có bộ", "gợi ý",
        "đề xuất", "recommend", "giống", "tương tự", "shop có",
        "màu", "chất liệu", "gấm", "lụa", "thêu"
    ]
    is_product_query = (
        user_intent == "recommendation" or
        any(kw in message.lower() for kw in PRODUCT_INTENT_KEYWORDS)
    )

    if is_product_query:
        # ── Đường dẫn PRODUCT RAG: Gemini + products collection ──
        product_context = await _get_product_context(limit=10)
        gemini_answer = chatbot.call_gemini_fallback(message, product_context=product_context)
        if gemini_answer:
            cleaned_answer, recommended_prods = await _get_recommended_products(gemini_answer)
        else:
            cleaned_answer = "Xin lỗi, mình chưa tư vấn được lúc này. Bạn thử lại sau nhé! 😊"
        return {
            "question": message,
            "answer": cleaned_answer,
            "found": True,
            "matched_question": "Gemini Product RAG",
            "category": "product_recommendation",
            "confidence": 0.9,
            "source": "gemini_rag",
            "age_range_used": user_age_range,
            "gender_used": user_gender,
            "recommended_products": recommended_prods
        }

    # 3. Nếu không phải câu hỏi sản phẩm -> Gọi Gemini fallback thông thường và TỰ HỌC
    gemini_answer = chatbot.call_gemini_fallback(message, product_context="")
    if gemini_answer:
        from chatbot.normalization import create_normalized_doc
        new_doc = create_normalized_doc(message, gemini_answer, source="gemini_learned")
        result = {
            "question": message,
            "answer": gemini_answer,
            "found": True,
            "matched_question": "Tri thức tự học từ Gemini AI Trợ lý",
            "category": new_doc.get("category", "general"),
            "confidence": 0.85,
            "source": "gemini_learned",
            "age_range_used": user_age_range,
            "gender_used": user_gender,
            "new_doc": new_doc,
            "recommended_products": []
        }
    else:
        result = {
            "question": message,
            "answer": "Mình chưa có thông tin về câu hỏi này. Bạn vui lòng thử lại nhé! 😊",
            "found": False,
            "confidence": 0.0,
            "age_range_used": user_age_range,
            "gender_used": user_gender,
            "recommended_products": []
        }

    # Cơ chế TỰ HỌC — chỉ lưu câu hỏi kiến thức chung, KHÔNG lưu product query
    if result.get("source") == "gemini_learned" and "new_doc" in result:
        new_doc = result["new_doc"]
        new_doc["_id"] = f"qa_learned_{len(all_qa)}"
        try:
            await qa_col.insert_one(new_doc)
            print(f"[Auto-Learning] Saved: {message.encode('ascii', errors='replace').decode('ascii')}")
        except Exception as e:
            print(f"[Auto-Learning Error] {str(e).encode('ascii', errors='replace').decode('ascii')}")

    result.pop("new_doc", None)
    return result


@app.post("/chat/with-image")
async def chat_with_image(req: ImageChatRequest):
    """
    Chatbot phân tích hình ảnh áo dài bằng Gemini Vision multimodal.
    Nhận: { message, image_base64, mime_type }
    Trả về: { answer, source, recommended_products }
    """
    if is_v2_enabled():
        import re
        search_res = await search_products_v2(products_col, providers_col, {"gender": "unknown"}, limit=3)
        all_valid = search_res["all_valid_products"]
        valid_by_id = {p["id"]: p for p in all_valid}
        context_lines = [
            f"- ID: {p['id']} | Tên: {p['name']} | Cửa hàng: {p['storeName']} | Giá thuê: {p['basePrice']:,}đ/ngày | Cọc: {p['depositAmount']:,}đ | Chất liệu: {', '.join(p['materials']) or 'N/A'} | Màu: {', '.join(p['colors']) or 'N/A'}"
            for p in all_valid[:12]
        ]
        answer = chatbot.call_gemini_with_image(
            question=req.message,
            image_base64=req.image_base64,
            mime_type=req.mime_type,
            product_context="\n".join(context_lines),
        )
        m = re.search(r"\[RECOMMENDED_IDS:\s*(.*?)\]", answer or "", re.IGNORECASE)
        cleaned = strip_markdown(re.sub(r"\[RECOMMENDED_IDS:\s*.*?\]", "", answer or "", flags=re.IGNORECASE).strip())
        prods = []
        if m:
            for rid in [i.strip() for i in m.group(1).split(",") if i.strip()]:
                if rid in valid_by_id and all(x["id"] != rid for x in prods):
                    prods.append(valid_by_id[rid])
                if len(prods) >= 3:
                    break
        return {
            "question": req.message,
            "answer": cleaned,
            "found": True,
            "source": "gemini_vision",
            "confidence": 0.95,
            "recommended_products": prods,
            "quick_replies": ["Xem thêm mẫu", "Tư vấn size", "Chính sách đặt cọc"],
            "chatbot_v2": True,
        }

    product_context = await _get_product_context(limit=8)
    answer = chatbot.call_gemini_with_image(
        question=req.message,
        image_base64=req.image_base64,
        mime_type=req.mime_type,
        product_context=product_context,
    )
    cleaned_answer, recommended_prods = await _get_recommended_products(answer)
    return {
        "question": req.message,
        "answer": cleaned_answer,
        "found": True,
        "source": "gemini_vision",
        "confidence": 0.95,
        "recommended_products": recommended_prods
    }

@app.post("/chat/feedback")
async def chat_feedback(req: ChatFeedbackRequest):
    """Store thumbs-up/down feedback (60d TTL); only stores message content if rating=='down' and consented."""
    from datetime import datetime, timezone
    rating_clean = req.rating.strip().lower()
    if rating_clean not in ("up", "down"):
        raise HTTPException(status_code=400, detail="rating must be 'up' or 'down'")

    reason_clean = (req.reason or "").strip().lower()
    if reason_clean not in ("", "wrong_info", "tone", "other"):
        reason_clean = "other"

    await _ensure_feedback_ttl_index()
    _record_feedback_event(rating_clean, reason_clean)

    doc = {
        "turn_id": req.turn_id,
        "rating": rating_clean,
        "reason": reason_clean if rating_clean == "down" and reason_clean else None,
        "source": req.source or "",
        "category": req.category or "",
        "consent_send_content": bool(req.consent_send_content and rating_clean == "down"),
        "createdAt": datetime.now(timezone.utc),
    }
    if doc["consent_send_content"]:
        doc["question"] = (req.question or "")[:500]
        doc["answer"] = (req.answer or "")[:1500]

    try:
        await chat_feedback_col.insert_one(doc)
    except Exception as e:
        print(f"[ChatFeedback Error] {e}")
    return {"ok": True, "turn_id": req.turn_id, "stored_content": doc["consent_send_content"]}


@app.get("/chat/metrics")
async def get_chat_metrics(x_internal_metrics_key: str | None = Header(default=None, alias="X-Internal-Metrics-Key")):
    """Return non-PII chatbot monitoring counters & 1h rolling rates. Fail-closed unless internal key matches."""
    expected = (os.getenv("AI_INTERNAL_METRICS_KEY") or "").strip()
    if not expected or not x_internal_metrics_key or not hmac.compare_digest(x_internal_metrics_key, expected):
        raise HTTPException(status_code=403, detail="Forbidden: invalid or missing internal metrics key")
    return {**_METRICS_COUNTERS, **_compute_window_metrics()}


@app.get("/chat/categories")
async def get_categories():
    """
    Lấy danh sách category Q&A
    """
    qa_col = db["qa_data"]
    categories = await qa_col.distinct("category")
    return {"categories": categories}


@app.get("/chat/qa-by-category/{category}")
async def get_qa_by_category(category: str):
    """
    Lấy tất cả Q&A theo category (collar, sleeve, tail, fabric...)
    """
    qa_col = db["qa_data"]
    qa_list = await qa_col.find({"category": category}).to_list(length=500)
    return {"category": category, "total": len(qa_list), "items": qa_list}
