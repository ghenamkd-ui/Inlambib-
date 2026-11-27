export interface TextTheme {
  id: string;
  label: string;
  className: string;
  textClass: string;
}

export const TEXT_THEMES: TextTheme[] = [
  {
    id: 'obsidian',
    label: 'فحمي',
    className: 'bg-zinc-900',
    textClass: 'text-zinc-50',
  },
  {
    id: 'crimson',
    label: 'ياقوتي',
    className: 'bg-gradient-to-br from-rose-700 via-rose-600 to-amber-600',
    textClass: 'text-white',
  },
  {
    id: 'ocean',
    label: 'بحري',
    className: 'bg-gradient-to-br from-slate-900 via-sky-900 to-cyan-800',
    textClass: 'text-white',
  },
  {
    id: 'emerald',
    label: 'زمردي',
    className: 'bg-gradient-to-br from-emerald-900 via-teal-800 to-emerald-700',
    textClass: 'text-white',
  },
  {
    id: 'linen',
    label: 'ورقي',
    className: 'bg-[#F5F2EB] border border-zinc-200',
    textClass: 'text-zinc-900',
  },
];

export function getTextTheme(id: string | null | undefined): TextTheme {
  return TEXT_THEMES.find((t) => t.id === id) ?? TEXT_THEMES[0];
}

export function formatRelativeArabicTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (diffMin === 1) return 'منذ دقيقة';
    if (diffMin === 2) return 'منذ دقيقتين';
    return `منذ ${diffMin} د`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    if (diffHr === 1) return 'منذ ساعة';
    if (diffHr === 2) return 'منذ ساعتين';
    return `منذ ${diffHr} س`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) {
    if (diffDay === 1) return 'منذ يوم';
    if (diffDay === 2) return 'منذ يومين';
    return `منذ ${diffDay} أيام`;
  }
  return new Intl.DateTimeFormat('ar', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(timestamp));
}

export function fileToDataUrl(file: File, maxBytes = 14 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) {
      reject(new Error('حجم الملف كبير جداً (الحد الأقصى 14 ميجابايت).'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة الملف.'));
      }
    };
    reader.onerror = () => reject(new Error('حدث خطأ أثناء قراءة الملف.'));
    reader.readAsDataURL(file);
  });
}
