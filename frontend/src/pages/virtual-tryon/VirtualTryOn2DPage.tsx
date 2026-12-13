import React, { useState, useEffect, useRef } from 'react';
import { 
  Camera, Upload, RefreshCw, Download,
  Check, Layers, ShieldCheck 
} from 'lucide-react';
import { virtualTryOn2DService } from '../../services/virtualTryOn2DService';
import { httpClient } from '../../services/httpClient';
import { getMediaUrl } from '../../shared/media/mediaUrl';
import { useToast } from '../../components/feedback/Toast';

interface SampleAoDaiItem {
  id: string;
  name: string;
  image: string;
}

const revokeIfBlob = (url: string | null) => {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
};

export const VirtualTryOn2DPage: React.FC = () => {
  const toast = useToast();
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personPreview, setPersonPreview] = useState<string | null>(null);
  const [clothFile, setClothFile] = useState<File | null>(null);
  const [clothPreview, setClothPreview] = useState<string | null>(null);
  const [sampleProducts, setSampleProducts] = useState<SampleAoDaiItem[]>([]);
  const [category, setCategory] = useState<'one-pieces' | 'tops'>('one-pieces');
  const [garmentPhotoType, setGarmentPhotoType] = useState<'flat-lay' | 'model'>('flat-lay');
  const [quality, setQuality] = useState<'fast' | 'hd'>('fast');
  
  const [loading, setLoading] = useState(false);
  const [stepMessage, setStepMessage] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  
  const [resultImageUrl, setResultImageUrl] = useState<string | null>(null);
  const [processTime, setProcessTime] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<'result' | 'original'>('result');

  const previewsRef = useRef<{ person: string | null; cloth: string | null; result: string | null }>({
    person: null,
    cloth: null,
    result: null,
  });

  useEffect(() => {
    previewsRef.current = { person: personPreview, cloth: clothPreview, result: resultImageUrl };
  }, [personPreview, clothPreview, resultImageUrl]);

  useEffect(() => {
    return () => {
      revokeIfBlob(previewsRef.current.person);
      revokeIfBlob(previewsRef.current.cloth);
      revokeIfBlob(previewsRef.current.result);
    };
  }, []);

  useEffect(() => {
    let active = true;
    httpClient
      .get<any>('/products?limit=4&sort=newest')
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
        const mapped = list
          .map((p: any) => {
            const rawImg = p.images?.[0] || p.coverImage || '';
            const resolved = getMediaUrl(rawImg) || rawImg;
            if (!resolved) return null;
            return {
              id: String(p._id || p.id),
              name: p.name || 'Áo dài TàGo',
              image: resolved,
            };
          })
          .filter(Boolean) as SampleAoDaiItem[];
        setSampleProducts(mapped.slice(0, 4));
      })
      .catch(() => {
        // Silent fallback if catalog endpoint is temporarily unavailable
      });

    return () => {
      active = false;
    };
  }, []);

  const handlePersonUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setPersonFile(file);
      setPersonPreview((prev) => {
        revokeIfBlob(prev);
        return URL.createObjectURL(file);
      });
      setResultImageUrl((prev) => {
        revokeIfBlob(prev);
        return null;
      });
    }
  };

  const handleClothUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setClothFile(file);
      setClothPreview((prev) => {
        revokeIfBlob(prev);
        return URL.createObjectURL(file);
      });
      setResultImageUrl((prev) => {
        revokeIfBlob(prev);
        return null;
      });
    }
  };

  const handleStartTryOn = async () => {
    if (!personFile && !personPreview) {
      toast.warning('Vui lòng tải lên hoặc chọn ảnh người mẫu / ảnh của bạn!');
      return;
    }
    if (!clothFile && !clothPreview) {
      toast.warning('Vui lòng tải lên hoặc chọn mẫu Áo Dài!');
      return;
    }

    setLoading(true);
    setProgressPercent(15);
    setStepMessage('Đang phân tích phom người và cấu trúc trang phục...');

    const progressTimer = setInterval(() => {
      setProgressPercent(prev => {
        if (prev < 45) return prev + 10;
        if (prev < 80) {
          setStepMessage('Đang căn chỉnh nếp vải và dáng tà áo dài...');
          return prev + 5;
        }
        if (prev < 95) {
          setStepMessage('Đang hoàn thiện chi tiết ánh sáng và chất liệu vải...');
          return prev + 2;
        }
        return prev;
      });
    }, 450);

    try {
      let finalPersonFile = personFile;
      if (!finalPersonFile && personPreview) {
        finalPersonFile = await virtualTryOn2DService.convertUrlToFile(personPreview, 'person.jpg');
      }

      let finalClothFile = clothFile;
      if (!finalClothFile && clothPreview) {
        finalClothFile = await virtualTryOn2DService.convertUrlToFile(clothPreview, 'cloth.jpg');
      }

      const res = await virtualTryOn2DService.generate2D({
        personFile: finalPersonFile!,
        clothFile: finalClothFile!,
        category,
        timesteps: quality === 'hd' ? 16 : 10,
        garmentPhotoType,
      });

      clearInterval(progressTimer);
      setProgressPercent(100);
      setStepMessage('Hoàn tất!');
      setResultImageUrl((prev) => {
        revokeIfBlob(prev);
        return res.imageUrl;
      });
      setProcessTime(res.timeSeconds || 12);
      setActiveTab('result');
      toast.success('Ướm thử áo dài thành công!');
    } catch (err: any) {
      clearInterval(progressTimer);
      console.error(err);
      toast.error(err?.message || 'Có lỗi xảy ra khi xử lý ảnh. Vui lòng thử lại!');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadResult = () => {
    if (!resultImageUrl) return;
    const a = document.createElement('a');
    a.href = resultImageUrl;
    a.download = `tago_aodai_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success('Đã tải ảnh về máy!');
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-20 pt-8" style={{ fontFamily: "var(--font-body)" }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header Hero */}
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-7 border-b border-[#EAE2D8] gap-4">
          <div>
            <h1
              className="text-3xl font-bold text-[#231F20] tracking-[-0.015em]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Thử áo dài trực tuyến
            </h1>
            <p className="text-[#5C5052] text-sm mt-1.5 max-w-2xl">
              Tải ảnh chân dung của bạn và chọn một mẫu áo dài để xem trước dáng áo lên người trong khoảng 10–15 giây.
            </p>
          </div>
        </div>

        {/* Main Grid: 2 Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 mt-8">
          {/* Cột trái: Bộ điều khiển & Tải ảnh (5 cols) */}
          <div className="lg:col-span-5 flex flex-col gap-5">
            {/* Box 1: Người mẫu */}
            <div className="bg-white rounded-2xl p-6 border border-[#EAE2D8] shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-[#231F20] flex items-center gap-2">
                  <Camera size={16} className="text-[#8E1B2E]" />
                  <span>1. Ảnh chân dung của bạn</span>
                </h2>
                {personPreview && (
                  <span className="text-xs text-[#15803D] font-semibold flex items-center gap-1">
                    <Check size={14} /> Đã chọn
                  </span>
                )}
              </div>

              <label className="relative w-full h-44 border-2 border-dashed border-[#D8CEC4] hover:border-[#8E1B2E] rounded-xl bg-[#FAF8F5] flex flex-col items-center justify-center cursor-pointer transition overflow-hidden group">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePersonUpload}
                  className="hidden"
                />
                {personPreview ? (
                  <img
                    src={personPreview}
                    alt="Người mẫu"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-center p-4">
                    <Upload size={22} className="mx-auto text-[#665B54] group-hover:text-[#8E1B2E] mb-2 transition" />
                    <span className="text-sm font-bold text-[#231F20] group-hover:text-[#8E1B2E] block">
                      Tải lên ảnh chân dung của bạn
                    </span>
                    <span className="text-xs text-[#665B54] mt-0.5 block">
                      Khuyên dùng ảnh nửa người hoặc toàn thân đứng thẳng
                    </span>
                  </div>
                )}
              </label>
            </div>

            {/* Box 2: Áo dài */}
            <div className="bg-white rounded-2xl p-6 border border-[#EAE2D8] shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-[#231F20] flex items-center gap-2">
                  <Layers size={16} className="text-[#8E1B2E]" />
                  <span>2. Chọn mẫu áo dài</span>
                </h2>
                {clothPreview && (
                  <span className="text-xs text-[#15803D] font-semibold flex items-center gap-1">
                    <Check size={14} /> Đã chọn
                  </span>
                )}
              </div>

              <label className="relative w-full h-40 border-2 border-dashed border-[#D8CEC4] hover:border-[#8E1B2E] rounded-xl bg-[#FAF8F5] flex flex-col items-center justify-center cursor-pointer transition overflow-hidden group">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleClothUpload}
                  className="hidden"
                />
                {clothPreview ? (
                  <img
                    src={clothPreview}
                    alt="Áo dài"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-center p-4">
                    <Upload size={22} className="mx-auto text-[#665B54] group-hover:text-[#8E1B2E] mb-2 transition" />
                    <span className="text-sm font-bold text-[#231F20] group-hover:text-[#8E1B2E] block">
                      Tải ảnh mẫu áo dài lên
                    </span>
                    <span className="text-xs text-[#665B54] mt-0.5 block">
                      Ảnh sản phẩm trải phẳng hoặc trên ma-nơ-canh
                    </span>
                  </div>
                )}
              </label>

              {sampleProducts.length > 0 && (
                <div className="mt-4 pt-4 border-t border-[#EAE2D8]">
                  <p className="text-xs font-semibold text-[#5C5052] mb-2.5">
                    Hoặc chọn nhanh mẫu áo dài trên TàGo
                  </p>
                  <div className="grid grid-cols-4 gap-2.5">
                    {sampleProducts.map((sample) => {
                      const isSelected = !clothFile && clothPreview === sample.image;
                      return (
                        <button
                          key={sample.id}
                          type="button"
                          onClick={() => {
                            setClothFile(null);
                            setClothPreview((prev) => {
                              revokeIfBlob(prev);
                              return sample.image;
                            });
                            setResultImageUrl((prev) => {
                              revokeIfBlob(prev);
                              return null;
                            });
                          }}
                          title={sample.name}
                          className={`group/sample text-left bg-transparent border-0 p-0 cursor-pointer focus:outline-none`}
                        >
                          <div
                            className={`aspect-[3/4] w-full rounded-lg overflow-hidden bg-[#F6F1EA] border transition ${
                              isSelected
                                ? 'border-[#8E1B2E] ring-2 ring-[#8E1B2E]/25'
                                : 'border-[#EAE2D8] group-hover/sample:border-[#8E1B2E]'
                            }`}
                          >
                            <img
                              src={sample.image}
                              alt={sample.name}
                              loading="lazy"
                              className="w-full h-full object-cover object-[center_15%] transition-transform duration-300 group-hover/sample:scale-105"
                            />
                          </div>
                          <span className="mt-1 block text-[11px] font-medium text-[#4A3E40] line-clamp-1">
                            {sample.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setCategory('one-pieces')}
                className={`py-2.5 px-3 font-bold rounded-xl border transition cursor-pointer ${
                  category === 'one-pieces'
                    ? 'bg-[#8E1B2E] text-white border-[#8E1B2E] shadow-xs'
                    : 'bg-white text-[#231F20] border-[#EAE2D8] hover:border-[#8E1B2E] hover:bg-[#FAF8F5]'
                }`}
              >
                Áo dài toàn thân
              </button>
              <button
                type="button"
                onClick={() => setCategory('tops')}
                className={`py-2.5 px-3 font-bold rounded-xl border transition cursor-pointer ${
                  category === 'tops'
                    ? 'bg-[#8E1B2E] text-white border-[#8E1B2E] shadow-xs'
                    : 'bg-white text-[#231F20] border-[#EAE2D8] hover:border-[#8E1B2E] hover:bg-[#FAF8F5]'
                }`}
              >
                Áo dài cách tân
              </button>
              <button
                type="button"
                onClick={() => setGarmentPhotoType(garmentPhotoType === 'flat-lay' ? 'model' : 'flat-lay')}
                className="py-2 px-3 font-semibold rounded-xl border border-[#EAE2D8] bg-white text-[#231F20] hover:border-[#8E1B2E] hover:bg-[#FAF8F5] transition cursor-pointer"
              >
                Ảnh áo: {garmentPhotoType === 'flat-lay' ? 'Đồ phẳng' : 'Mẫu đang mặc'}
              </button>
              <button
                type="button"
                onClick={() => setQuality(quality === 'fast' ? 'hd' : 'fast')}
                className="py-2 px-3 font-semibold rounded-xl border border-[#EAE2D8] bg-white text-[#231F20] hover:border-[#8E1B2E] hover:bg-[#FAF8F5] transition cursor-pointer"
              >
                Chế độ: {quality === 'fast' ? 'Nhanh (10 bước)' : 'Nét cao (16 bước)'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleStartTryOn}
              disabled={loading}
              className="w-full py-3.5 px-6 rounded-xl bg-[#8E1B2E] hover:bg-[#741524] text-white font-bold text-sm shadow-sm transition transform active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer border-none"
            >
              {loading ? (
                <>
                  <RefreshCw size={18} className="animate-spin" />
                  <span>Đang ghép trang phục ({progressPercent}%)...</span>
                </>
              ) : (
                <>
                  <Layers size={18} />
                  <span>Ướm thử áo dài</span>
                </>
              )}
            </button>

            {loading && (
              <div className="p-4 rounded-xl bg-[#FBF1F3] border border-[#F0DCE0]">
                <div className="w-full bg-[#F0DCE0] rounded-full h-2 overflow-hidden mb-2">
                  <div
                    className="bg-[#8E1B2E] h-2 rounded-full transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <p className="text-xs text-[#8E1B2E] font-semibold text-center animate-pulse">
                  {stepMessage}
                </p>
              </div>
            )}
          </div>

          {/* Cột phải: Xem kết quả thử đồ (7 cols) */}
          <div className="lg:col-span-7 flex flex-col bg-white rounded-2xl border border-[#EAE2D8] shadow-xs overflow-hidden min-h-[580px]">
            <div className="px-6 py-4 border-b border-[#EAE2D8] flex items-center justify-between bg-[#FAF8F5]">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#231F20]">
                  Xem trước trang phục
                </h2>
                {processTime && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs bg-[#EFFAF3] text-[#15803D] font-bold">
                    {processTime}s
                  </span>
                )}
              </div>

              {resultImageUrl && (
                <div className="flex items-center gap-1.5 bg-[#F6F1EA] p-1 rounded-lg border border-[#EAE2D8]">
                  <button
                    type="button"
                    onClick={() => setActiveTab('original')}
                    className={`px-3 py-1 text-xs rounded-md font-semibold transition cursor-pointer ${
                      activeTab === 'original' 
                        ? 'bg-white text-[#231F20] shadow-xs' 
                        : 'text-[#5C5052] hover:text-[#231F20]'
                    }`}
                  >
                    Ảnh gốc
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('result')}
                    className={`px-3 py-1 text-xs rounded-md font-semibold transition cursor-pointer ${
                      activeTab === 'result' 
                        ? 'bg-[#8E1B2E] text-white shadow-xs' 
                        : 'text-[#5C5052] hover:text-[#231F20]'
                    }`}
                  >
                    Ảnh sau thử
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 flex items-center justify-center p-6 bg-[#FAF8F5]">
              {resultImageUrl ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center max-h-[520px]">
                  <img
                    src={activeTab === 'result' ? resultImageUrl : (personPreview || '')}
                    alt="Kết quả thử áo dài"
                    className="max-h-[520px] max-w-full object-contain rounded-xl shadow-md border border-[#EAE2D8]"
                  />
                  {activeTab === 'result' && (
                    <div className="absolute top-3 left-3 px-3 py-1.5 bg-[#231F20]/85 backdrop-blur text-white text-xs font-semibold rounded-lg shadow-md">
                      Ảnh mô phỏng ướm thử
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center p-10 max-w-md">
                  <h3 className="text-base font-bold text-[#231F20] mb-2">
                    Chọn ảnh và mẫu áo dài để bắt đầu
                  </h3>
                  <p className="text-xs text-[#5C5052] leading-relaxed">
                    Tải lên ảnh chân dung rõ mặt, chọn mẫu áo dài có sẵn hoặc ảnh trang phục của bạn rồi bấm{' '}
                    <strong className="text-[#8E1B2E] font-semibold">Ướm thử áo dài</strong>.
                  </p>
                </div>
              )}
            </div>

            {resultImageUrl && (
              <div className="px-6 py-4 border-t border-[#EAE2D8] flex items-center justify-between bg-white">
                <span className="text-xs text-[#5C5052] flex items-center gap-1.5">
                  <ShieldCheck size={16} className="text-[#15803D]" />
                  Ảnh mô phỏng sẵn sàng tải về
                </span>
                <button
                  type="button"
                  onClick={handleDownloadResult}
                  className="px-5 py-2.5 rounded-xl bg-[#8E1B2E] hover:bg-[#741524] text-white font-bold text-xs flex items-center gap-2 shadow-xs transition cursor-pointer border-none"
                >
                  <Download size={15} /> Tải ảnh về máy
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default VirtualTryOn2DPage;
