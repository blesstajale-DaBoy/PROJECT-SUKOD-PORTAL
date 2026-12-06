import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Image as ImageIcon,
  Link2,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { PortalBannerConfig } from '../types/assessment';
import { connectGoogleDrive, getDriveAccessToken } from '../services/googleDriveService';

interface PortalBannerManagerModalProps {
  open: boolean;
  banner: PortalBannerConfig | null;
  schoolName: string;
  onClose: () => void;
  onBannerChange: (nextBanner: PortalBannerConfig | null, bannerBase64?: string) => void;
}

const TARGET_WIDTH = 2210;
const TARGET_HEIGHT = 315;
const MAX_GIF_MB = 15;

export const PortalBannerManagerModal: React.FC<PortalBannerManagerModalProps> = ({
  open,
  banner,
  schoolName,
  onClose,
  onBannerChange,
}) => {
  const [uploadMethod, setUploadMethod] = useState<'local' | 'google'>(
    banner?.sourceType === 'google' ? 'google' : 'local'
  );
  const [googleUrl, setGoogleUrl] = useState(banner?.googleUrl || '');
  const [altText, setAltText] = useState(banner?.altText || '');
  const [busy, setBusy] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setUploadMethod(banner?.sourceType === 'google' ? 'google' : 'local');
    setGoogleUrl(banner?.googleUrl || '');
    setAltText(banner?.altText || '');
    setErrorMsg('');
    setSuccessMsg('');
    setConfirmDelete(false);
  }, [open, banner]);

  if (!open) return null;

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Could not read the selected GIF file.'));
      reader.readAsDataURL(file);
    });

  const handleLocalGifFile = async (file: File | null | undefined) => {
    if (!file) return;
    setErrorMsg('');
    setSuccessMsg('');

    const isGifName = file.name.toLowerCase().endsWith('.gif');
    const isGifMime = file.type === 'image/gif';
    if (!isGifName && !isGifMime) {
      setErrorMsg('Only GIF format (.gif) files are supported for the Portal Banner.');
      return;
    }
    if (file.size > MAX_GIF_MB * 1024 * 1024) {
      setErrorMsg(`GIF file is too large. Maximum allowed size is ${MAX_GIF_MB} MB.`);
      return;
    }

    setBusy(true);
    try {
      const fileBase64 = await readFileAsBase64(file);
      const res = await fetch('/api/banner/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64,
          fileName: file.name,
          altText: altText.trim() || `${schoolName} Official Portal Banner`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        banner?: PortalBannerConfig;
        bannerBase64?: string;
        error?: string;
      };
      if (!res.ok || !data.banner) {
        throw new Error(data.error || 'Failed to upload GIF banner.');
      }
      onBannerChange(data.banner, data.bannerBase64 || fileBase64);
      const dimNote =
        data.banner.width && data.banner.height
          ? ` (${data.banner.width} × ${data.banner.height} px)`
          : '';
      setSuccessMsg(`Portal GIF banner uploaded & auto-synced to Cloud${dimNote}. Now live for Preview and Live Published.`);
      setConfirmDelete(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload GIF banner.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleGoogleLinkUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = googleUrl.trim();
    if (!trimmed) {
      setErrorMsg('Please paste a Google Drive share link or direct Google GIF URL.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setBusy(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const driveToken = getDriveAccessToken();
      if (driveToken) {
        headers.Authorization = `Bearer ${driveToken}`;
      }
      const res = await fetch('/api/banner/from-google-link', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          googleUrl: trimmed,
          altText: altText.trim() || `${schoolName} Official Portal Banner`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        banner?: PortalBannerConfig;
        bannerBase64?: string;
        error?: string;
      };
      if (!res.ok || !data.banner) {
        throw new Error(data.error || 'Could not load GIF banner from that Google link.');
      }
      onBannerChange(data.banner, data.bannerBase64);
      const dimNote =
        data.banner.width && data.banner.height
          ? ` (${data.banner.width} × ${data.banner.height} px)`
          : '';
      setSuccessMsg(`Portal GIF banner loaded & auto-synced to Cloud${dimNote}. Now live for Preview and Live Published.`);
      setConfirmDelete(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not load GIF banner from that Google link.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConnectDriveAndRetry = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      await connectGoogleDrive();
      setSuccessMsg('Google Drive connected. Click "Upload from Google Link" to import private Drive GIFs.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not connect Google Drive.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBannerDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banner) return;
    setErrorMsg('');
    setSuccessMsg('');
    setSavingMeta(true);
    try {
      const res = await fetch('/api/banner', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          altText: altText.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        banner?: PortalBannerConfig;
        error?: string;
      };
      if (!res.ok || !data.banner) {
        throw new Error(data.error || 'Could not save banner changes.');
      }
      onBannerChange(data.banner);
      setSuccessMsg('Banner details updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update banner details.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDeleteBanner = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setDeleting(true);
    try {
      const res = await fetch('/api/banner', { method: 'DELETE' });
      if (!res.ok) {
        throw new Error('Failed to delete portal banner.');
      }
      onBannerChange(null);
      setGoogleUrl('');
      setAltText('');
      setConfirmDelete(false);
      setSuccessMsg('Portal banner deleted. It has been removed from Admin, Teacher, and Student views.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete portal banner.');
    } finally {
      setDeleting(false);
    }
  };

  const isExactTargetSize =
    banner?.width === TARGET_WIDTH && banner?.height === TARGET_HEIGHT;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-white rounded-xl border border-stone-200 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="bg-[#661224] text-white px-5 py-4 flex items-center justify-between border-b-2 border-[#C99422]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#7A162B] border border-[#C99422]/60 flex items-center justify-center shrink-0">
              <ImageIcon className="w-5 h-5 text-[#FBF1D6]" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight leading-tight">
                Portal Banner Manager (Admin Only)
              </h2>
              <p className="text-xs text-[#FBF1D6]/90 mt-0.5">
                Recommended size: {TARGET_WIDTH} × {TARGET_HEIGHT} px · GIF format (.gif) · Reveal-only for Teachers &amp; Students
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#FBF1D6] hover:bg-white/15 transition-colors"
            aria-label="Close Banner Manager"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Status Alerts */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{errorMsg}</p>
            </div>
          )}
          {successMsg && (
            <div className="flex items-start gap-2.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{successMsg}</p>
            </div>
          )}

          {/* Live Banner Preview (Exact 2210 × 315 aspect ratio) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-stone-700">
                Active Banner Preview ({TARGET_WIDTH} × {TARGET_HEIGHT} px)
              </span>
              {banner && (
                <div className="flex items-center gap-2 text-[11px] text-stone-600">
                  <span className="font-semibold text-[#661224]">{banner.sourceName}</span>
                  <span>·</span>
                  <span>
                    {banner.sourceType === 'google' ? 'Google Link' : 'Local GIF'}
                  </span>
                  {banner.width && banner.height && (
                    <>
                      <span>·</span>
                      <span
                        className={
                          isExactTargetSize
                            ? 'text-emerald-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                        }
                      >
                        {banner.width} × {banner.height} px
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {banner?.url ? (
              <div className="rounded-lg border border-stone-200 overflow-hidden bg-[#4A0B18] shadow-sm">
                <div className="w-full aspect-[2210/315] relative overflow-hidden">
                  <img
                    src={banner.url}
                    alt={banner.altText || `${schoolName} Portal Banner`}
                    width={TARGET_WIDTH}
                    height={TARGET_HEIGHT}
                    className="w-full h-full object-cover block"
                  />
                </div>
              </div>
            ) : (
              <div className="w-full aspect-[2210/315] rounded-lg border-2 border-dashed border-stone-300 bg-stone-50 flex flex-col items-center justify-center text-center px-4">
                <ImageIcon className="w-6 h-6 text-stone-400 mb-1" />
                <p className="text-xs font-semibold text-stone-600">
                  No GIF banner uploaded yet
                </p>
                <p className="text-[11px] text-stone-500">
                  Upload a {TARGET_WIDTH} × {TARGET_HEIGHT} px .gif below to display above the Welcome section.
                </p>
              </div>
            )}

            {banner?.width && banner?.height && !isExactTargetSize && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5">
                Uploaded GIF is {banner.width} × {banner.height} px. It is scaled cleanly into the {TARGET_WIDTH} × {TARGET_HEIGHT} px banner frame; for sharpest display without cropping, export your GIF at exactly {TARGET_WIDTH} × {TARGET_HEIGHT} px.
              </p>
            )}
          </div>

          {/* Upload / Replace Section */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-stone-900">
                {banner ? 'Replace / Upload New GIF Banner' : 'Upload GIF Banner'}
              </h3>
              <div className="inline-flex rounded-lg bg-white border border-stone-200 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setUploadMethod('local');
                    setErrorMsg('');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    uploadMethod === 'local'
                      ? 'bg-[#661224] text-white shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Local File (.gif)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUploadMethod('google');
                    setErrorMsg('');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    uploadMethod === 'google'
                      ? 'bg-[#661224] text-white shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Google Link
                </button>
              </div>
            </div>

            {uploadMethod === 'local' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const dropped = e.dataTransfer.files?.[0];
                  void handleLocalGifFile(dropped);
                }}
                className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
                  dragActive
                    ? 'border-[#661224] bg-[#661224]/5'
                    : 'border-stone-300 bg-white hover:border-[#C99422]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".gif,image/gif"
                  disabled={busy}
                  onChange={(e) => void handleLocalGifFile(e.target.files?.[0])}
                  className="hidden"
                />
                <div className="flex flex-col items-center gap-2">
                  <div className="w-10 h-10 rounded-full bg-[#661224]/10 text-[#661224] flex items-center justify-center">
                    {busy ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Upload className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-stone-800">
                      {busy ? 'Uploading & verifying GIF banner...' : 'Drag & drop your GIF banner here, or browse from your computer'}
                    </p>
                    <p className="text-[11px] text-stone-500 mt-0.5">
                      Required format: .gif · Target dimensions: {TARGET_WIDTH} × {TARGET_HEIGHT} px · Max {MAX_GIF_MB} MB
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#661224] hover:bg-[#520E1D] text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Choose Local GIF File
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleGoogleLinkUpload} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Paste Google Drive / Google Link (.gif)
                  </label>
                  <input
                    type="url"
                    value={googleUrl}
                    onChange={(e) => setGoogleUrl(e.target.value)}
                    placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#661224] focus:ring-2 focus:ring-[#661224]/15"
                    disabled={busy}
                  />
                  <p className="text-[11px] text-stone-500 mt-1">
                    Set Google Drive sharing to &ldquo;Anyone with the link (Viewer)&rdquo;, or connect Google Drive for private files.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={busy || !googleUrl.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#661224] hover:bg-[#520E1D] text-white text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    {busy ? 'Fetching GIF from Google...' : 'Upload from Google Link'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConnectDriveAndRetry}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors disabled:opacity-60"
                  >
                    Connect Google Drive (Private Link)
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Edit Banner Metadata + Delete Controls (only when banner exists) */}
          {banner && (
            <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-4">
              <form onSubmit={handleSaveBannerDetails} className="space-y-3">
                <div className="flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-[#661224]" />
                  <h3 className="text-sm font-bold text-stone-900">Edit Banner Details</h3>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Banner Description / Alt Text
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={altText}
                      onChange={(e) => setAltText(e.target.value)}
                      maxLength={200}
                      placeholder={`${schoolName} Official Portal Banner`}
                      className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-[#661224] focus:ring-2 focus:ring-[#661224]/15"
                    />
                    <button
                      type="submit"
                      disabled={savingMeta}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#C99422] hover:bg-[#B2811B] text-white text-xs font-semibold transition-colors disabled:opacity-60 shrink-0"
                    >
                      {savingMeta ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      Save Edit
                    </button>
                  </div>
                </div>
              </form>

              <div className="pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-stone-800">Delete Active Banner</p>
                  <p className="text-[11px] text-stone-500">
                    Removes the GIF banner from Admin, Teacher, and Student dashboards immediately.
                  </p>
                </div>

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    disabled={deleting}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Banner
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-red-700">Confirm delete?</span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBanner()}
                      disabled={deleting}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      Yes, Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-stone-800 hover:bg-stone-900 text-white text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
