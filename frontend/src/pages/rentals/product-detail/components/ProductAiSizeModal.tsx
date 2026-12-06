import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  HelpCircle,
  Info,
  RefreshCw,
  Ruler,
  Sparkles,
  Table2,
  XCircle,
} from "lucide-react";
import { Modal } from "../../../../components/common/Modal";
import { httpClient } from "../../../../services/httpClient";
import {
  bodyKeys,
  sizeRecommendationApi,
} from "../../../../features/rentals/services/sizeRecommendationApi";
import type {
  BodyKey,
  Measurements,
  PublicChart,
  Recommendation,
} from "../../../../features/rentals/services/sizeRecommendationApi";
import { ProductSizeChartTable } from "./ProductSizeChartTable";
import "./productSizeRecommendation.css";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  productId: string;
  productName: string;
  isAuthenticated: boolean;
  onApplySize: (size: string) => void;
};

const labels: Record<BodyKey, string> = {
  height: "Chiều cao",
  weight: "Cân nặng",
  chest: "Vòng ngực",
  waist: "Vòng eo",
  hip: "Vòng mông",
  shoulder: "Ngang vai",
  bicep: "Vòng bắp tay",
};

const placeholders: Record<BodyKey, string> = {
  height: "VD: 162",
  weight: "VD: 52",
  chest: "VD: 86",
  waist: "VD: 68",
  hip: "VD: 92",
  shoulder: "VD: 38",
  bicep: "VD: 26",
};

const empty = (): Record<BodyKey, string> => ({
  height: "",
  weight: "",
  chest: "",
  waist: "",
  hip: "",
  shoulder: "",
  bicep: "",
});

const statusLabels: Record<Recommendation["status"], string> = {
  UNAVAILABLE: "Chưa có dữ liệu tư vấn đáng tin cậy",
  MATCH: "Size phù hợp với các số đo đã kiểm tra",
  MULTIPLE_MATCHES: "Có nhiều size phù hợp",
  PRELIMINARY: "Gợi ý sơ bộ — chưa xác nhận độ vừa",
  NO_MATCH: "Chưa có size phù hợp",
  INSUFFICIENT_DATA: "Chưa đủ dữ liệu để chọn size",
};

const outcomeLabels: Record<
  Recommendation["evaluations"][number]["outcome"],
  string
> = {
  MATCH: "Phù hợp theo bảng",
  PRELIMINARY: "Sơ bộ — cần kiểm tra",
  REJECTED: "Có số đo chưa khớp",
  MISSING: "Chưa đủ dữ liệu",
};

const missingLabel = (key: BodyKey | "fitPreference") =>
  key === "fitPreference" ? "sở thích mặc" : labels[key].toLowerCase();

const describeViolation = (
  violation: Recommendation["evaluations"][number]["violations"][number],
) => {
  const name = labels[violation.measurement];
  const { min, max } = violation.expected;
  if (violation.kind === "BODY_RANGE")
    return `${name} ${violation.actual} ${violation.unit} nằm ngoài ${min}–${max} ${violation.unit}, lệch ${violation.deviation} ${violation.unit}.`;
  const actual = violation.actual as { min: number; max: number };
  const overlap = violation.coverage === "PARTIAL_OVERLAP";
  return `${name}: độ cử động ${actual.min}–${actual.max} cm ${overlap ? "chỉ giao một phần với" : "không giao với"} khoảng ${min}–${max} cm cửa hàng khai báo; lệch tối đa ${violation.deviation} cm. Cần hỏi cửa hàng trước khi chọn.`;
};

const roundTwo = (value: number) => Math.round(value * 100) / 100;

interface FitBarItem {
  key: BodyKey;
  label: string;
  unit: string;
  actual: number;
  min: number;
  max: number;
  inRange: boolean;
  deviationText: string;
  markerPercent: number;
  zoneStartPercent: number;
  zoneWidthPercent: number;
}

function buildBodyFitBars(
  chart: PublicChart,
  size: string,
  values: Record<BodyKey, string>,
  visibleKeys: BodyKey[],
): FitBarItem[] {
  if (chart.measurementType !== "BODY") return [];
  const row = chart.rows.find((r) => r.size === size);
  if (!row) return [];

  const lengthFactor = chart.lengthUnit === "IN" ? 2.54 : 1;
  const weightFactor = chart.weightUnit === "LB" ? 0.45359237 : 1;

  const items: FitBarItem[] = [];
  for (const key of visibleKeys) {
    const rawRange = row[key];
    const text = values[key].trim();
    if (!rawRange || !text) continue;
    const actual = Number(text);
    if (!Number.isFinite(actual) || actual <= 0) continue;

    const factor = key === "weight" ? weightFactor : lengthFactor;
    const min = roundTwo(rawRange.min * factor);
    const max = roundTwo(rawRange.max * factor);
    const unit = key === "weight" ? "kg" : "cm";

    const span = Math.max(max - min, 4);
    const viewMin = Math.max(0, min - span * 0.75);
    const viewMax = max + span * 0.75;
    const viewSpan = Math.max(viewMax - viewMin, 1);

    const clampPercent = (v: number) =>
      Math.max(4, Math.min(96, ((v - viewMin) / viewSpan) * 100));

    const zoneStartPercent = clampPercent(min);
    const zoneEndPercent = clampPercent(max);
    const markerPercent = clampPercent(actual);
    const inRange = actual >= min - 1e-8 && actual <= max + 1e-8;

    let deviationText = "Đạt chuẩn";
    if (actual < min - 1e-8) {
      deviationText = `Nhỏ hơn ${roundTwo(min - actual)} ${unit}`;
    } else if (actual > max + 1e-8) {
      deviationText = `Lớn hơn ${roundTwo(actual - max)} ${unit}`;
    }

    items.push({
      key,
      label: labels[key],
      unit,
      actual,
      min,
      max,
      inRange,
      deviationText,
      markerPercent,
      zoneStartPercent,
      zoneWidthPercent: Math.max(zoneEndPercent - zoneStartPercent, 4),
    });
  }
  return items;
}

export function ProductAiSizeModal(props: Props) {
  if (!props.isOpen) return null;
  return (
    <ProductAiSizeModalContent
      key={`${props.productId}:${props.isAuthenticated}`}
      {...props}
    />
  );
}

function ProductAiSizeModalContent({
  isOpen,
  onClose,
  productId,
  productName,
  isAuthenticated,
  onApplySize,
}: Props) {
  const [values, setValues] = useState(empty);
  const [fit, setFit] = useState<Measurements["fitPreference"]>(null);
  const [chart, setChart] = useState<PublicChart | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [profileNote, setProfileNote] = useState("");
  const [result, setResult] = useState<Recommendation | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [selectedEvalSize, setSelectedEvalSize] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"result" | "chart">("result");
  const [showAllEvaluations, setShowAllEvaluations] = useState(false);
  const requestGeneration = useRef(0);

  useEffect(() => {
    requestGeneration.current += 1;
    let cancelled = false;
    Promise.all([
      sizeRecommendationApi.chart(productId),
      isAuthenticated
        ? httpClient
            .get<{
              preferences?: { sizeInfo?: Partial<Measurements> };
            }>("/users/me")
            .catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([response, profile]) => {
        if (cancelled) return;
        setChart(response.sizeChart);
        setLoaded(true);
        const info = profile?.preferences?.sizeInfo;
        if (info) {
          setValues(
            Object.fromEntries(
              bodyKeys.map((key) => [
                key,
                typeof info[key] === "number" &&
                Number.isFinite(info[key]) &&
                info[key]! > 0
                  ? String(info[key])
                  : "",
              ]),
            ) as ReturnType<typeof empty>,
          );
          setFit(
            info.fitPreference &&
              ["SLIM", "REGULAR", "COMFORT"].includes(info.fitPreference)
              ? info.fitPreference
              : null,
          );
          setProfileNote(
            "Đã điền số đo từ hồ sơ. Bạn có thể sửa cho lần tư vấn này.",
          );
        } else {
          setProfileNote(
            "Nhập số đo thực tế để hệ thống đối chiếu chính xác với bảng size.",
          );
        }
      })
      .catch(() => {
        if (!cancelled)
          setError("Không tải được bảng size. Hãy đóng và mở lại để thử lại.");
      });
    return () => {
      cancelled = true;
      requestGeneration.current += 1;
    };
  }, [productId, isAuthenticated]);

  const input = (): Measurements => {
    const data = Object.fromEntries(
      bodyKeys.map((key) => {
        const text = values[key].trim();
        if (!text) return [key, null];
        const value = Number(text);
        if (
          !Number.isFinite(value) ||
          value <= 0 ||
          value > (key === "weight" ? 1000 : 300)
        )
          throw new Error(
            `${labels[key]} chưa hợp lệ. Hãy nhập số dương theo đơn vị hiển thị.`,
          );
        return [key, value];
      }),
    ) as Record<BodyKey, number | null>;
    return { ...data, fitPreference: fit };
  };

  const calculate = async () => {
    const generation = requestGeneration.current;
    setLoading(true);
    setError("");
    setResult(null);
    setSelectedEvalSize(null);
    setShowAllEvaluations(false);
    try {
      const response = await sizeRecommendationApi.recommend(productId, {
        ...input(),
        fitPreference: chart?.measurementType === "GARMENT" ? fit : null,
      });
      if (generation !== requestGeneration.current) return;
      if (response.chartVersion !== chart?.version) {
        const latest = await sizeRecommendationApi.chart(productId);
        if (generation !== requestGeneration.current) return;
        setChart(latest.sizeChart);
        setError(
          "Bảng size đã thay đổi. Hãy kiểm tra bảng mới và bấm gợi ý lại.",
        );
        return;
      }
      setResult(response);
      setRightTab("result");
      const preferred =
        response.candidates[0] ??
        response.closestSizes[0] ??
        response.evaluations[0]?.size ??
        null;
      setSelectedEvalSize(preferred);
    } catch (err) {
      if (generation === requestGeneration.current)
        setError(
          err instanceof Error
            ? err.message
            : "Không lấy được gợi ý. Không có size nào được tự chọn.",
        );
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  };

  const applySize = async (size: string) => {
    const generation = requestGeneration.current;
    setLoading(true);
    setError("");
    try {
      const latest = await sizeRecommendationApi.chart(productId);
      if (generation !== requestGeneration.current) return;
      if (
        latest.status !== "READY" ||
        latest.sizeChart?.version !== result?.chartVersion
      ) {
        setChart(latest.sizeChart);
        setResult(null);
        setError(
          "Bảng size đã thay đổi hoặc chưa xác nhận. Hãy lấy gợi ý mới trước khi chọn size.",
        );
        return;
      }
      onApplySize(size);
    } catch {
      if (generation === requestGeneration.current)
        setError("Không kiểm tra được bảng size hiện tại. Chưa áp dụng size.");
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  };

  const saveProfile = async () => {
    setSavingProfile(true);
    setError("");
    try {
      await httpClient.patch("/users/me/preferences", {
        preferences: { sizeInfo: input() },
      });
      setProfileNote("Đã cập nhật số đo vào hồ sơ.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không lưu được số đo.");
    } finally {
      setSavingProfile(false);
    }
  };

  const loadMeasurementsFromProfile = async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError("");
    try {
      const profile = await httpClient.get<{
        preferences?: { sizeInfo?: Partial<Measurements> };
      }>("/users/me");
      const info = profile?.preferences?.sizeInfo;
      if (!info) {
        setProfileNote(
          "Hồ sơ chưa có số đo. Bạn có thể nhập rồi lưu lại cho lần sau.",
        );
        return;
      }
      setValues(
        Object.fromEntries(
          bodyKeys.map((key) => [
            key,
            typeof info[key] === "number" &&
            Number.isFinite(info[key]) &&
            info[key]! > 0
              ? String(info[key])
              : "",
          ]),
        ) as ReturnType<typeof empty>,
      );
      setFit(
        info.fitPreference &&
          ["SLIM", "REGULAR", "COMFORT"].includes(info.fitPreference)
          ? info.fitPreference
          : null,
      );
      setResult(null);
      setSelectedEvalSize(null);
      setProfileNote(
        "Đã lấy số đo mới nhất từ hồ sơ. Bạn có thể chỉnh sửa cho lần tư vấn này.",
      );
    } catch {
      setError("Không lấy được số đo từ hồ sơ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  };

  const visibleKeys = chart
    ? bodyKeys.filter(
        (key) =>
          (key !== "shoulder" && key !== "bicep") ||
          chart.rows.some((row) => row[key]),
      )
    : [];

  const filledCount = visibleKeys.filter((k) => values[k].trim() !== "").length;

  const activeEval = result
    ? (result.evaluations.find((row) => row.size === selectedEvalSize) ??
      result.evaluations.find(
        (row) =>
          row.size === (result.candidates[0] ?? result.closestSizes[0]),
      ) ??
      result.evaluations[0] ??
      null)
    : null;

  const fitBars =
    chart && activeEval
      ? buildBodyFitBars(chart, activeEval.size, values, visibleKeys)
      : [];

  const canApply =
    result?.status === "MATCH" || result?.status === "MULTIPLE_MATCHES";

  const renderOutcomeIcon = (
    outcome: Recommendation["evaluations"][number]["outcome"],
  ) => {
    if (outcome === "MATCH") return <CheckCircle2 size={14} aria-hidden="true" />;
    if (outcome === "PRELIMINARY")
      return <AlertCircle size={14} aria-hidden="true" />;
    if (outcome === "MISSING") return <HelpCircle size={14} aria-hidden="true" />;
    return <XCircle size={14} aria-hidden="true" />;
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Gợi ý size thông minh"
      maxWidth="940px"
    >
      <div className="product-size-recommendation">
        {error && (
          <div role="alert" className="size-rec-alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {!loaded && !error && (
          <div className="size-rec-state-card" role="status">
            <Sparkles size={20} className="size-rec-spin-soft" aria-hidden="true" />
            <div>
              <strong>Đang tải bảng size và hồ sơ…</strong>
              <p>Hệ thống đang đồng bộ số đo chuẩn từ cửa hàng cho {productName}.</p>
            </div>
          </div>
        )}

        {loaded && !chart && (
          <div className="size-rec-state-card size-rec-state-card--muted" role="status">
            <Info size={20} aria-hidden="true" />
            <div>
              <strong>Chưa có bảng size xác nhận</strong>
              <p>
                Cửa hàng chưa có bảng size đã xác nhận. Bạn vẫn xem và đặt thuê
                được, nhưng hiện chưa đủ dữ liệu để tư vấn size.
              </p>
            </div>
          </div>
        )}

        {chart && (
          <>
            <div className="size-rec-context-bar">
              <div className="size-rec-context-info">
                <span className="size-rec-product-pill">
                  <Sparkles size={13} aria-hidden="true" />
                  {productName}
                </span>
                <span className="size-rec-chart-meta">
                  {chart.measurementType === "BODY"
                    ? "Bảng số đo cơ thể"
                    : "Bảng số đo thực tế của áo"}{" "}
                  • v{chart.version}
                </span>
              </div>
              <div className="size-rec-progress-pill" aria-label="Tiến độ nhập số đo">
                <span>
                  Đã nhập <strong>{filledCount}</strong>/{visibleKeys.length} chỉ số
                </span>
                <span className="size-rec-progress-track" aria-hidden="true">
                  <span
                    className="size-rec-progress-fill"
                    style={{
                      width: `${visibleKeys.length ? Math.round((filledCount / visibleKeys.length) * 100) : 0}%`,
                    }}
                  />
                </span>
              </div>
            </div>

            <div className="size-rec-workspace">
              {/* LEFT COLUMN: INPUT FORM */}
              <div className="size-rec-panel size-rec-panel--input">
                <div className="size-rec-panel-header">
                  <div className="size-rec-panel-title">
                    <Ruler size={16} aria-hidden="true" />
                    <h4>Số đo của bạn</h4>
                  </div>
                  {isAuthenticated && (
                    <div className="size-rec-profile-tools">
                      <button
                        className="size-rec-chip-btn"
                        type="button"
                        disabled={loading || savingProfile}
                        onClick={() => void loadMeasurementsFromProfile()}
                      >
                        <RefreshCw size={12} aria-hidden="true" />
                        <span>Lấy số đo từ hồ sơ</span>
                      </button>
                      <button
                        className="size-rec-chip-btn size-rec-chip-btn--save"
                        type="button"
                        disabled={savingProfile || loading}
                        onClick={() => void saveProfile()}
                      >
                        <BookmarkCheck size={12} aria-hidden="true" />
                        <span>
                          {savingProfile ? "Đang lưu…" : "Lưu số đo vào hồ sơ"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {profileNote && (
                  <div className="size-recommendation-profile-note" role="status">
                    <Info size={14} aria-hidden="true" />
                    <p>{profileNote}</p>
                  </div>
                )}

                <fieldset
                  disabled={loading || savingProfile}
                  className="size-recommendation-fields"
                >
                  {visibleKeys.map((key) => {
                    const isMissing = result?.missingMeasurements?.includes(key);
                    const isFilled = values[key].trim() !== "";
                    const unit = key === "weight" ? "kg" : "cm";
                    return (
                      <label
                        key={key}
                        className={`size-rec-field ${isMissing ? "size-rec-field--invalid" : ""} ${isFilled ? "size-rec-field--filled" : ""}`}
                      >
                        <span className="size-rec-field-label">
                          {labels[key]} ({unit})
                        </span>
                        <div className="size-rec-input-wrap">
                          <input
                            aria-label={`${labels[key]} (${unit})`}
                            type="number"
                            min="1"
                            max={key === "weight" ? 1000 : 300}
                            step="0.1"
                            placeholder={placeholders[key]}
                            value={values[key]}
                            aria-invalid={isMissing || undefined}
                            onChange={(e) => {
                              setValues({ ...values, [key]: e.target.value });
                              setResult(null);
                              setSelectedEvalSize(null);
                            }}
                          />
                          <span className="size-rec-unit-badge" aria-hidden="true">
                            {unit}
                          </span>
                        </div>
                        {isMissing && (
                          <span className="size-recommendation-field-hint">
                            Cần bổ sung để kiểm tra bảng size này.
                          </span>
                        )}
                      </label>
                    );
                  })}

                  {chart.measurementType === "GARMENT" && (
                    <label
                      className={`size-rec-field size-rec-field--full ${
                        result?.missingMeasurements?.includes("fitPreference")
                          ? "size-rec-field--invalid"
                          : ""
                      }`}
                    >
                      <span className="size-rec-field-label">Sở thích mặc</span>
                      <select
                        value={fit ?? ""}
                        aria-invalid={
                          result?.missingMeasurements?.includes(
                            "fitPreference",
                          ) || undefined
                        }
                        onChange={(e) => {
                          setFit(
                            (e.target.value ||
                              null) as Measurements["fitPreference"],
                          );
                          setResult(null);
                          setSelectedEvalSize(null);
                        }}
                      >
                        <option value="">Chưa chọn</option>
                        <option value="SLIM">Ôm (tôn dáng)</option>
                        <option value="REGULAR">Vừa vặn chuẩn</option>
                        <option value="COMFORT">Thoải mái (rộng nhẹ)</option>
                      </select>
                      {result?.missingMeasurements?.includes(
                        "fitPreference",
                      ) && (
                        <span className="size-recommendation-field-hint">
                          Cần chọn kiểu mặc có quy tắc được cửa hàng khai báo.
                        </span>
                      )}
                    </label>
                  )}
                </fieldset>

                {chart.measurementType === "BODY" && (
                  <p className="size-rec-fit-disclaimer">
                    <Info size={13} aria-hidden="true" />
                    <span>
                      Sở thích mặc chỉ được tính khi cửa hàng khai báo quy tắc
                      độ cử động cho bảng số đo áo.
                    </span>
                  </p>
                )}

                <details className="size-rec-guide">
                  <summary>
                    <span>Hướng dẫn đo cơ thể chuẩn</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </summary>
                  <ul className="size-rec-guide-list">
                    <li>
                      <strong>3 vòng:</strong> Đo bằng thước dây tại phần nở
                      nhất (ngực, mông) và nhỏ nhất (eo). Giữ thước ngang, không
                      siết chặt.
                    </li>
                    <li>
                      <strong>Số đo thật:</strong> Nhập số đo cơ thể thực tế;
                      không tự cộng thêm độ rộng hay lấy số đo áo.
                    </li>
                    <li>
                      <strong>Vai &amp; bắp tay:</strong> Ngang vai đo từ mỏm
                      vai này sang mỏm vai kia; bắp tay đo vòng phần rộng nhất.
                    </li>
                  </ul>
                </details>

                <button
                  className="size-recommendation-button size-recommendation-button--primary size-rec-submit-btn"
                  type="button"
                  disabled={loading || savingProfile}
                  onClick={() => void calculate()}
                >
                  <Sparkles size={16} aria-hidden="true" />
                  <span>
                    {loading
                      ? "Đang đối chiếu bảng size…"
                      : "Gợi ý size theo bảng của mẫu áo"}
                  </span>
                </button>
              </div>

              {/* RIGHT COLUMN: RESULT & CHART */}
              <div className="size-rec-panel size-rec-panel--output">
                <div className="size-rec-tabs" role="tablist" aria-label="Thông tin đối chiếu">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === "result"}
                    className={`size-rec-tab ${rightTab === "result" ? "is-active" : ""}`}
                    onClick={() => setRightTab("result")}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    <span>Kết quả phân tích</span>
                    {result && result.candidates.length > 0 && (
                      <span className="size-rec-tab-badge">
                        {result.candidates.join(", ")}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === "chart"}
                    className={`size-rec-tab ${rightTab === "chart" ? "is-active" : ""}`}
                    onClick={() => setRightTab("chart")}
                  >
                    <Table2 size={14} aria-hidden="true" />
                    <span>Bảng size mẫu áo (v{chart.version})</span>
                  </button>
                </div>

                {rightTab === "chart" ? (
                  <div className="size-rec-chart-pane">
                    <div className="size-rec-chart-head">
                      <strong>
                        {chart.measurementType === "BODY"
                          ? "Số đo cơ thể phù hợp"
                          : "Số đo thực tế của áo"}
                      </strong>
                      <span>
                        Chiều dài: {chart.lengthUnit.toLowerCase()} • Cân nặng:{" "}
                        {chart.weightUnit.toLowerCase()}
                      </span>
                    </div>
                    <ProductSizeChartTable
                      chart={chart}
                      selectedSize={result?.candidates[0]}
                    />
                  </div>
                ) : !result ? (
                  <div className="size-rec-empty-output">
                    <div className="size-rec-empty-hero">
                      <div className="size-rec-empty-icon" aria-hidden="true">
                        <Sparkles size={22} />
                      </div>
                      <h4>Sẵn sàng đối chiếu theo mẫu áo này</h4>
                      <p>
                        Hệ thống kiểm tra trực tiếp từng chỉ số bạn nhập với{" "}
                        <strong>{chart.rows.length} kích cỡ</strong> của{" "}
                        <em>{productName}</em> — không suy đoán thay bạn.
                      </p>
                      <div className="size-rec-preview-sizes">
                        {chart.rows.map((r) => (
                          <span key={r.size} className="size-rec-preview-chip">
                            Size {r.size}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="size-rec-mini-chart-wrap">
                      <div className="size-rec-mini-chart-title">
                        <span>Xem nhanh bảng size (phiên bản {chart.version})</span>
                        <button
                          type="button"
                          className="size-rec-link-btn"
                          onClick={() => setRightTab("chart")}
                        >
                          Mở rộng bảng
                        </button>
                      </div>
                      <ProductSizeChartTable chart={chart} />
                    </div>
                  </div>
                ) : (
                  <section
                    className="size-recommendation-result"
                    aria-label="Kết quả tư vấn size"
                    aria-live="polite"
                  >
                    {/* HERO SUMMARY CARD */}
                    <div
                      className={`size-rec-hero size-rec-hero--${result.status.toLowerCase()}`}
                    >
                      <div className="size-rec-hero-top">
                        <span
                          className={`size-recommendation-status size-recommendation-status--${result.status.toLowerCase()}`}
                        >
                          {result.status === "MATCH"
                            ? "Phù hợp"
                            : result.status === "MULTIPLE_MATCHES"
                              ? "Có lựa chọn"
                              : "Cần kiểm tra"}
                        </span>
                        <h3>{statusLabels[result.status]}</h3>
                      </div>

                      {result.candidates.length > 0 && (
                        <div className="size-rec-hero-match">
                          <div className="size-recommendation-candidates">
                            <span>Size nên chọn</span>
                            <div className="size-rec-candidate-badges">
                              {result.candidates.map((size) => (
                                <strong key={size} className="size-rec-candidate-pill">
                                  {size}
                                </strong>
                              ))}
                            </div>
                          </div>

                          {canApply && (
                            <div className="size-recommendation-actions size-recommendation-actions--apply">
                              {result.candidates.map((size) => (
                                <button
                                  className="size-recommendation-button size-recommendation-button--primary"
                                  key={size}
                                  type="button"
                                  disabled={loading || savingProfile}
                                  onClick={() => void applySize(size)}
                                >
                                  <Check size={15} aria-hidden="true" />
                                  <span>Chọn size {size}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* MISSING MEASUREMENTS GUIDANCE */}
                    {!!result.missingMeasurements?.length && (
                      <div className="size-recommendation-guidance">
                        <AlertCircle size={16} aria-hidden="true" />
                        <p>
                          {`Hãy bổ sung ${result.missingMeasurements.map(missingLabel).join(", ")} để kiểm tra đầy đủ. Hệ thống không tự suy đoán các số đo còn thiếu.`}
                        </p>
                      </div>
                    )}

                    {!!result.missingChartMeasurements?.length && (
                      <div className="size-recommendation-guidance">
                        <Info size={16} aria-hidden="true" />
                        <p>
                          {`Bảng của cửa hàng còn thiếu ${result.missingChartMeasurements.map(missingLabel).join(", ")} ở một số size. Hãy liên hệ cửa hàng để bổ sung.`}
                        </p>
                      </div>
                    )}

                    {/* WARNINGS */}
                    {result.warnings.length > 0 && (
                      <div className="size-rec-warnings">
                        {result.warnings.map((warning, index) => (
                          <div key={index} className="size-rec-warning-item">
                            <Info size={14} aria-hidden="true" />
                            <span>{warning}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* CLOSEST SIZES FOR NO_MATCH */}
                    {result.status === "NO_MATCH" &&
                      result.closestSizes?.length > 0 && (
                        <div className="size-recommendation-nearest">
                          <h4>Size lệch ít nhất để bạn đối chiếu</h4>
                          <p className="size-rec-nearest-desc">
                            Chưa size nào đáp ứng đủ các số đo. Các size dưới đây
                            chỉ để tham khảo; hệ thống không tự chọn size để đặt
                            thuê.
                          </p>
                          <div className="size-rec-nearest-list">
                            {result.closestSizes.map((size) => {
                              const evaluation = result.evaluations.find(
                                (row) => row.size === size,
                              );
                              return (
                                <div key={size} className="size-rec-nearest-card">
                                  <div className="size-rec-nearest-badge">
                                    Size {size}
                                  </div>
                                  <ul>
                                    {evaluation?.violations?.map((violation) => (
                                      <li
                                        key={`${violation.measurement}:${violation.kind}`}
                                      >
                                        {describeViolation(violation)}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {/* INTERACTIVE SMART BREAKDOWN */}
                    {result.evaluations.length > 0 && (
                      <div className="size-rec-breakdown">
                        <div className="size-rec-breakdown-head">
                          <span>Chi tiết đối chiếu từng size</span>
                          <button
                            type="button"
                            className="size-rec-link-btn"
                            onClick={() =>
                              setShowAllEvaluations((prev) => !prev)
                            }
                          >
                            {showAllEvaluations
                              ? "Thu gọn danh sách"
                              : `Xem cả ${result.evaluations.length} size`}
                          </button>
                        </div>

                        <div
                          className="size-rec-eval-pills"
                          role="tablist"
                          aria-label="Chọn size để xem phân tích"
                        >
                          {result.evaluations.map((row) => {
                            const isSelected = activeEval?.size === row.size;
                            const isClosest = result.closestSizes.includes(
                              row.size,
                            );
                            return (
                              <button
                                key={row.size}
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                className={`size-rec-eval-pill size-rec-eval-pill--${row.outcome.toLowerCase()} ${isSelected ? "is-selected" : ""}`}
                                onClick={() => setSelectedEvalSize(row.size)}
                              >
                                {renderOutcomeIcon(row.outcome)}
                                <span className="size-rec-eval-pill-name">
                                  Size {row.size}
                                </span>
                                {row.outcome === "MATCH" ? (
                                  <span className="size-rec-eval-pill-tag">
                                    Khớp
                                  </span>
                                ) : isClosest ? (
                                  <span className="size-rec-eval-pill-tag">
                                    Gần nhất
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>

                        {activeEval && !showAllEvaluations && (
                          <div className="size-rec-eval-card">
                            <div className="size-rec-eval-card-head">
                              <div>
                                <strong>Size {activeEval.size}</strong>
                                <span
                                  className={`size-rec-outcome-badge size-rec-outcome-badge--${activeEval.outcome.toLowerCase()}`}
                                >
                                  {renderOutcomeIcon(activeEval.outcome)}
                                  {outcomeLabels[activeEval.outcome]}
                                </span>
                              </div>
                            </div>

                            {fitBars.length > 0 && (
                              <div className="size-rec-fit-bars">
                                {fitBars.map((bar) => (
                                  <div key={bar.key} className="size-rec-fit-row">
                                    <div className="size-rec-fit-row-meta">
                                      <span className="size-rec-fit-label">
                                        {bar.label}
                                      </span>
                                      <span className="size-rec-fit-numbers">
                                        Bạn: <strong>{bar.actual}</strong>{" "}
                                        {bar.unit} • Chuẩn:{" "}
                                        {bar.min === bar.max
                                          ? bar.min
                                          : `${bar.min}–${bar.max}`}{" "}
                                        {bar.unit}
                                      </span>
                                      <span
                                        className={`size-rec-fit-delta ${
                                          bar.inRange ? "is-ok" : "is-warn"
                                        }`}
                                      >
                                        {bar.deviationText}
                                      </span>
                                    </div>
                                    <div
                                      className="size-rec-fit-track"
                                      aria-hidden="true"
                                    >
                                      <div
                                        className="size-rec-fit-zone"
                                        style={{
                                          left: `${bar.zoneStartPercent}%`,
                                          width: `${bar.zoneWidthPercent}%`,
                                        }}
                                      />
                                      <div
                                        className={`size-rec-fit-marker ${
                                          bar.inRange ? "is-ok" : "is-warn"
                                        }`}
                                        style={{ left: `${bar.markerPercent}%` }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {activeEval.reasons.length > 0 && (
                              <ul className="size-rec-reason-list">
                                {activeEval.reasons.map((reason, index) => (
                                  <li key={index}>{reason}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {showAllEvaluations && (
                          <div className="size-rec-all-evals">
                            {result.evaluations.map((row) => (
                              <div
                                key={row.size}
                                className={`size-rec-eval-card size-rec-eval-card--compact`}
                              >
                                <div className="size-rec-eval-card-head">
                                  <div>
                                    <strong>Size {row.size}</strong>
                                    <span
                                      className={`size-rec-outcome-badge size-rec-outcome-badge--${row.outcome.toLowerCase()}`}
                                    >
                                      {renderOutcomeIcon(row.outcome)}
                                      {outcomeLabels[row.outcome]}
                                    </span>
                                  </div>
                                </div>
                                {row.reasons.length > 0 && (
                                  <ul className="size-rec-reason-list">
                                    {row.reasons.map((reason, index) => (
                                      <li key={index}>{reason}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
