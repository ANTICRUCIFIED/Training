import React, { useState } from 'react';
import { CheckCircle2, FolderOpen, Share2, ShieldCheck, Users, X } from 'lucide-react';

export interface DriveShareModalTargetVideo {
  id?: string;
  title: string;
  driveFileId: string;
}

interface DriveShareConfirmModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  videos: DriveShareModalTargetVideo[];
  emails: string[];
  busy: boolean;
  needsPickerNotice?: boolean;
  errorText?: string | null;
  onPickVideoInDrive?: () => void;
  onConfirm: (options: { makeLinkViewable: boolean }) => void;
  onCancel: () => void;
}

export const DriveShareConfirmModal: React.FC<DriveShareConfirmModalProps> = ({
  isOpen,
  title,
  subtitle,
  videos,
  emails,
  busy,
  needsPickerNotice = false,
  errorText = null,
  onPickVideoInDrive,
  onConfirm,
  onCancel,
}) => {
  const [makeLinkViewable, setMakeLinkViewable] = useState<boolean>(true);

  if (!isOpen) return null;

  const previewEmails = emails.slice(0, 8);
  const remainingEmails = Math.max(0, emails.length - previewEmails.length);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      onClick={() => !busy && onCancel()}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50">
          <div className="flex items-start gap-3">
            <Share2 className="w-5 h-5 text-[#1F6E82] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold text-slate-900">{title}</h2>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Affected Videos */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Training Video(s) to Update ({videos.length})</span>
              <span className="font-mono text-[11px] text-slate-500">Viewer Access</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-32 overflow-y-auto">
              {videos.map((v, idx) => (
                <div
                  key={`${v.driveFileId}-${idx}`}
                  className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="font-medium text-slate-900 truncate">{v.title}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {v.driveFileId.slice(0, 12)}…
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Target Authorized Emails */}
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#1F6E82]" />
                <span>Authorized Recipients ({emails.length})</span>
              </span>
              <span className="text-[11px] font-medium text-emerald-700">Role: Viewer</span>
            </div>
            {emails.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {previewEmails.map((email) => (
                  <span
                    key={email}
                    className="px-2 py-0.5 text-[11px] bg-white border border-slate-200 rounded text-slate-700 font-mono"
                  >
                    {email}
                  </span>
                ))}
                {remainingEmails > 0 && (
                  <span className="px-2 py-0.5 text-[11px] bg-slate-100 rounded text-slate-600 font-mono">
                    +{remainingEmails} more
                  </span>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No member emails are assigned to this track yet.
              </p>
            )}
          </div>

          {/* Unlisted portal autoplay sharing toggle */}
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-teal-200 bg-teal-50/50 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={makeLinkViewable}
              disabled={busy}
              onChange={(e) => setMakeLinkViewable(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#0D2C45] shrink-0 cursor-pointer"
            />
            <div className="text-xs leading-relaxed">
              <span className="font-semibold text-slate-900 block">
                Enable seamless portal autoplay (Unlisted link Viewer)
              </span>
              <span className="text-slate-600">
                Allows approved learners in this portal to stream and auto-play this video directly
                without browser third-party Drive cookie blocks. Only authorized portal users can
                load the player.
              </span>
            </div>
          </label>

          {needsPickerNotice && (
            <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-950 space-y-2.5">
              <p className="leading-relaxed">
                Google Drive per-file permissions require selecting this video once via Google
                Picker so the portal can manage its Viewer access without requesting full Drive
                permissions.
              </p>
              {onPickVideoInDrive && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onPickVideoInDrive}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Select Video via Google Picker</span>
                </button>
              )}
            </div>
          )}

          {errorText && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">
              {errorText}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Uses per-file access only — never reads unrelated Drive files.</span>
            </span>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-60 transition-colors cursor-pointer"
            >
              Skip for Now
            </button>
            <button
              type="button"
              disabled={busy || (emails.length === 0 && !makeLinkViewable)}
              onClick={() => onConfirm({ makeLinkViewable })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{busy ? 'Sharing Video Access...' : 'Confirm & Share on Google Drive'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
