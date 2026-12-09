import React, { useState } from 'react';
import { 
  Sparkles, Camera, Upload, RefreshCw, Download,
  Check, Layers, ShieldCheck 
} from 'lucide-react';
import { virtualTryOn2DService } from '../../services/virtualTryOn2DService';
import { useToast } from '../../components/feedback/Toast';

export const VirtualTryOn2DPage: React.FC = () => {
  const toast = useToast();
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personPreview, setPersonPreview] = useState<string | null>(null);
  const [clothFile, setClothFile] = useState<File | null>(null);
  const [clothPreview, setClothPreview] = useState<string | null>(null);
  const category = 'one-pieces';
  
  const [loading, setLoading] = useState(false);
  const [stepMessage, setStepMessage] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  
  const [resultImageUrl, setResultImageUrl] = useState<string | null>(null);
  const [processTime, setProcessTime] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<'result' | 'original'>('result');

  const handlePersonUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setPersonFile(file);
      setPersonPreview(URL.createObjectURL(file));
      setResultImageUrl(null);
    }
  };

  const handleClothUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setClothFile(file);
      setClothPreview(URL.createObjectURL(file));
      setResultImageUrl(null);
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
          setStepMessage('AI đang ghép nếp vải và tà áo dài (Fashn-VTON)...');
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
        timesteps: 10,
      });

      clearInterval(progressTimer);
      setProgressPercent(100);
      setStepMessage('Hoàn tất!');
      setResultImageUrl(res.imageUrl);
      setProcessTime(res.timeSeconds || 12);
      setActiveTab('result');
      toast.success('Ướm thử Áo Dài 2D hoàn tất thành công!');
    } catch (err: any) {
      clearInterval(progressTimer);
      console.error(err);
      toast.error(err?.message || 'Có lỗi xảy ra khi gọi AI Server. Vui lòng kiểm tra lại URL API!');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadResult = () => {
    if (!resultImageUrl) return;
    const a = document.createElement('a');
    a.href = resultImageUrl;
    a.download = `atpp_aodai_2d_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success('Đã tải ảnh về máy!');
  };

  return (
    <div className="min-h-screen bg-stone-50 pb-20 pt-8" style={{ fontFamily: "var(--font-body)" }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header Hero */}
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-8 border-b border-stone-200 gap-4">
          <div>
            <h1 className="text-3xl font-extrabold text-stone-900 tracking-tight">
              Phòng Thử Đồ Áo Dài AI Trực Tuyến
            </h1>
            <p className="text-stone-600 text-sm mt-1.5 max-w-2xl">
              Ướm thử các mẫu Áo Dài truyền thống và hiện đại lên ảnh chân dung của bạn bằng công nghệ Fashn-VTON 2D chỉ trong 10–15 giây mà không cần thay trang phục thực tế.
            </p>
          </div>
        </div>

        {/* Main Grid: 2 Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 mt-8">
          {/* Cột trái: Bộ điều khiển & Tải ảnh (5 cols) */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            {/* Box 1: Người mẫu */}
            <div className="bg-white rounded-3xl p-6 border border-stone-200 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-stone-900 uppercase tracking-wider flex items-center gap-2">
                  <Camera size={16} className="text-[#8E1B2E]" />
                  1. Ảnh Người Mẫu / Của Bạn
                </h2>
                {personPreview && (
                  <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                    <Check size={14} /> Đã chọn
                  </span>
                )}
              </div>

              <label className="relative w-full h-44 border-2 border-dashed border-stone-300 hover:border-[#8E1B2E] rounded-2xl bg-stone-50/70 flex flex-col items-center justify-center cursor-pointer transition overflow-hidden group">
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
                    <Upload size={24} className="mx-auto text-stone-500 group-hover:text-[#8E1B2E] mb-2 transition" />
                    <span className="text-sm font-bold text-stone-700 group-hover:text-[#8E1B2E] block">
                      Tải lên ảnh chân dung của bạn
                    </span>
                    <span className="text-xs text-stone-600 mt-0.5 block">
                      Khuyên dùng ảnh nửa người hoặc toàn thân đứng thẳng
                    </span>
                  </div>
                )}
              </label>
            </div>

            {/* Box 2: Áo Dài */}
            <div className="bg-white rounded-3xl p-6 border border-stone-200 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-stone-900 uppercase tracking-wider flex items-center gap-2">
                  <Layers size={16} className="text-[#8E1B2E]" />
                  2. Chọn Mẫu Áo Dài
                </h2>
                {clothPreview && (
                  <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                    <Check size={14} /> Đã chọn
                  </span>
                )}
              </div>

              <label className="relative w-full h-44 border-2 border-dashed border-stone-300 hover:border-[#8E1B2E] rounded-2xl bg-stone-50/70 flex flex-col items-center justify-center cursor-pointer transition overflow-hidden group">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleClothUpload}
                  className="hidden"
                />
                {clothPreview ? (
                  <img
                    src={clothPreview}
                    alt="Áo Dài"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="text-center p-4">
                    <Upload size={24} className="mx-auto text-stone-500 group-hover:text-[#8E1B2E] mb-2 transition" />
                    <span className="text-sm font-bold text-stone-700 group-hover:text-[#8E1B2E] block">
                      Tải lên ảnh trang phục Áo Dài
                    </span>
                    <span className="text-xs text-stone-600 mt-0.5 block">
                      Ảnh sản phẩm Áo Dài phẳng hoặc trên ma-nơ-canh
                    </span>
                  </div>
                )}
              </label>
            </div>

            <button
              type="button"
              onClick={handleStartTryOn}
              disabled={loading}
              className="w-full py-4 px-8 rounded-2xl bg-[#8E1B2E] hover:bg-[#741524] text-white font-extrabold text-base shadow-xl shadow-[#8E1B2E]/20 transition transform active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <RefreshCw size={20} className="animate-spin" />
                  <span>Đang Ghép Áo Dài AI ({progressPercent}%)...</span>
                </>
              ) : (
                <>
                  <Sparkles size={20} />
                  <span>Bắt Đầu Ướm Thử Áo Dài 2D</span>
                </>
              )}
            </button>

            {loading && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-100">
                <div className="w-full bg-rose-200 rounded-full h-2 overflow-hidden mb-2">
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

          {/* Cột phải: Xem Kết quả Thử đồ (7 cols) */}
          <div className="lg:col-span-7 flex flex-col bg-white rounded-3xl border border-stone-200 shadow-sm overflow-hidden min-h-[580px]">
            <div className="px-6 py-4 border-b border-stone-100 flex items-center justify-between bg-stone-50/50">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-stone-800 uppercase tracking-wider">
                  Kết Quả Thử Áo Dài
                </h2>
                {processTime && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800 font-bold">
                    Tốc độ: {processTime}s
                  </span>
                )}
              </div>

              {resultImageUrl && (
                <div className="flex items-center gap-2 bg-stone-200/60 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setActiveTab('original')}
                    className={`px-3 py-1 text-xs rounded-lg font-bold transition ${
                      activeTab === 'original' 
                        ? 'bg-white text-stone-900 shadow-xs' 
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Ảnh Gốc
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('result')}
                    className={`px-3 py-1 text-xs rounded-lg font-bold transition ${
                      activeTab === 'result' 
                        ? 'bg-[#8E1B2E] text-white shadow-xs' 
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Ảnh Sau Thử
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 flex items-center justify-center p-6 bg-stone-50/30">
              {resultImageUrl ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center max-h-[520px]">
                  <img
                    src={activeTab === 'result' ? resultImageUrl : (personPreview || '')}
                    alt="Kết quả thử Áo Dài"
                    className="max-h-[520px] max-w-full object-contain rounded-2xl shadow-xl border border-stone-200"
                  />
                  {activeTab === 'result' && (
                    <div className="absolute top-3 left-3 px-3 py-1.5 bg-stone-900/80 backdrop-blur text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md">
                      <Sparkles size={13} className="text-amber-400" />
                      Ghép bằng AI 2D Fashn-VTON
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center p-10 max-w-md">
                  <h3 className="text-base font-bold text-stone-800 mb-2 inline-flex items-center justify-center gap-2">
                    <Sparkles size={18} className="text-[#8E1B2E]" />
                    <span>Studio Thử Áo Dài 2D Đã Sẵn Sàng</span>
                  </h3>
                  <p className="text-xs text-stone-600 leading-relaxed">
                    Tải ảnh của bạn ở cột bên trái, chọn một mẫu Áo Dài yêu thích và bấm 
                    <strong className="text-[#8E1B2E] font-semibold"> "Bắt Đầu Ướm Thử Áo Dài 2D"</strong>. 
                    Mô hình AI sẽ tự động phân tích dáng người, nếp gấp vải và may chiếc Áo Dài ôm sát vóc dáng của bạn!
                  </p>
                </div>
              )}
            </div>

            {resultImageUrl && (
              <div className="px-6 py-4 border-t border-stone-100 flex items-center justify-between bg-white">
                <span className="text-xs text-stone-600 flex items-center gap-1.5">
                  <ShieldCheck size={16} className="text-emerald-700" />
                  Độ phân giải tiêu chuẩn cao - Sẵn sàng chia sẻ
                </span>
                <button
                  type="button"
                  onClick={handleDownloadResult}
                  className="px-5 py-2.5 rounded-xl bg-[#8E1B2E] hover:bg-[#741524] text-white font-bold text-xs flex items-center gap-2 shadow-sm transition"
                >
                  <Download size={15} /> Tải Ảnh Đầy Đủ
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
