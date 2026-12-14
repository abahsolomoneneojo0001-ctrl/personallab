import { X, LogIn, LogOut, Trash2, BookOpen, Layers, UserCheck } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { SavedPersonaRecord, SavedResearchRecord, SavedSvgRecord } from '../lib/firebase';

interface CloudLibraryModalProps {
  open: boolean;
  user: User | null;
  personas: SavedPersonaRecord[];
  reports: SavedResearchRecord[];
  svgProjects: SavedSvgRecord[];
  onClose: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onDeletePersona: (id: string) => Promise<void>;
  onLoadPersona: (record: SavedPersonaRecord) => void;
}

export function CloudLibraryModal({
  open,
  user,
  personas,
  reports,
  svgProjects,
  onClose,
  onSignIn,
  onSignOut,
  onDeletePersona,
  onLoadPersona,
}: CloudLibraryModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">Cloud Account &amp; Saved Library</h2>
            <p className="text-xs text-slate-500">
              {user ? `Signed in as ${user.displayName || user.email}` : 'Sign in with Google to save personas, research, and SVG layers.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {!user ? (
            <div className="py-10 text-center space-y-4">
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Authenticate with Google Sign-In to persist your custom personas, Deep Research reports, and editable SVG diagrams in Firestore.
              </p>
              <button
                type="button"
                onClick={() => void onSignIn()}
                className="px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                Sign in with Google
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between p-4 rounded-lg bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-3 min-w-0">
                  <UserCheck className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{user.displayName || 'Learner'}</div>
                    <div className="text-xs text-slate-500 truncate">{user.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">Saved Personas ({personas.length})</h3>
                {personas.length === 0 ? (
                  <p className="text-xs text-slate-500">No saved personas yet. Build a persona and click Save Persona.</p>
                ) : (
                  <div className="space-y-2">
                    {personas.map((p) => (
                      <div key={p.id} className="p-3 rounded-lg border border-slate-200 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{p.displayName}</div>
                          <div className="text-xs text-slate-500 truncate">
                            {p.roleTitle} · Voice: {p.recommendedVoice}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onLoadPersona(p)}
                            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeletePersona(p.id)}
                            aria-label={`Delete ${p.displayName}`}
                            className="p-1.5 rounded hover:bg-red-50 text-slate-500 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-sky-700" aria-hidden="true" />
                  Saved Deep Research Reports ({reports.length})
                </h3>
                {reports.length === 0 ? (
                  <p className="text-xs text-slate-500">No saved research reports yet.</p>
                ) : (
                  <div className="space-y-2">
                    {reports.map((r) => (
                      <div key={r.id} className="p-3 rounded-lg border border-slate-200 space-y-1">
                        <div className="text-xs font-semibold text-slate-900">{r.topic}</div>
                        <p className="text-xs text-slate-600 line-clamp-2">{r.summary}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-sky-700" aria-hidden="true" />
                  Saved SVG Layer Projects ({svgProjects.length})
                </h3>
                {svgProjects.length === 0 ? (
                  <p className="text-xs text-slate-500">No saved SVG layer diagrams yet.</p>
                ) : (
                  <div className="space-y-2">
                    {svgProjects.map((s) => (
                      <div key={s.id} className="p-3 rounded-lg border border-slate-200">
                        <div className="text-xs font-semibold text-slate-900">{s.title}</div>
                        <div className="text-xs text-slate-500 truncate">{s.prompt}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
