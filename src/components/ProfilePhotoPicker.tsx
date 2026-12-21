import { useEffect, useState } from 'react';

type ProfilePhotoPickerProps = {
  currentUrl?: string | null;
  onChange: (file: File | null) => void;
  disabled?: boolean;
};

export function ProfilePhotoPicker({ currentUrl, onChange, disabled = false }: ProfilePhotoPickerProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const chooseFile = (next: File | null) => {
    setFile(next);
    onChange(next);
  };

  return (
    <div className="flex items-center gap-4">
      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
        {(previewUrl || currentUrl) ? (
          <img src={previewUrl || currentUrl || ''} alt="Profile preview" className="h-full w-full object-cover" />
        ) : (
          <span className="text-2xl font-semibold text-slate-400">+</span>
        )}
      </div>
      <div className="min-w-0 space-y-1">
        <label className="label-text">Profile picture</label>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          aria-label="Choose profile picture"
          disabled={disabled}
          onChange={(event) => chooseFile(event.target.files?.[0] || null)}
          className="block w-full text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:px-3 file:py-2 file:text-sm file:font-medium"
        />
        <p className="text-xs text-slate-500">JPG, PNG, WebP or AVIF · up to 5 MB. You can change it later.</p>
        {file && <button type="button" onClick={() => chooseFile(null)} disabled={disabled} className="text-xs text-slate-500 underline">Remove selected image</button>}
      </div>
    </div>
  );
}
