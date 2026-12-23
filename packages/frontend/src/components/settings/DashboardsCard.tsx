import { useEffect, useRef, useState } from 'react';
import { EmojiPicker } from '@/components/settings/EmojiPicker';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';
import { useMask } from '@/contexts/StreamingModeContext';
import { MaskedInput } from '@/components/Masked';
import { useWorkspaces, type Workspace } from '@/hooks/useWorkspaces';
import { useOverviewEmoji } from '@/hooks/useOverviewEmoji';
import { ALL_PANELS_LABEL } from '@/lib/pageQueries';
import { Check, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';

interface DragPreview {
  workspaceId: string;
  targetId: string;
  from: number;
  to: number;
  offset: number;
  destination: number;
  height: number;
  settling: boolean;
}

/**
 * Gestão dos painéis (os "containers" do GTM): criar, renomear, excluir e
 * escolher o ativo. A barra lateral só seleciona; o resto mora aqui.
 */
export function DashboardsCard() {
  const { activeWorkspaceId, isOverview, workspaces, setActiveWorkspace } = useWorkspaceContext();
  const { isLoading, createWorkspace, updateWorkspace, updateWorkspaceEmoji, isReordering, reorderWorkspaces, deleteWorkspace } = useWorkspaces();
  const overviewEmoji = useOverviewEmoji();
  const { mask } = useMask();

  const [createOpen, setCreateOpen] = useState(false);
  const [newEmoji, setNewEmoji] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const panelListRef = useRef<HTMLDivElement>(null);
  const pointerDrag = useRef<{
    workspaceId: string;
    pointerId: number;
    startY: number;
    slots: { id: string; top: number; height: number }[];
    from: number;
    active: boolean;
  } | null>(null);
  const settlingDrag = useRef(false);
  const settleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  // O alvo fica guardado depois de fechar para o título não piscar vazio na animação.
  const [toDelete, setToDelete] = useState<Workspace | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Refs para devolver o foco a quem usa teclado depois de renomear ou fechar a exclusão.
  const newNameRef = useRef<HTMLInputElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const pencilRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const trashRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const renameFocusId = useRef<string | null>(null);
  const deletedRef = useRef(false);
  const afterDeleteFocusId = useRef<string | null>(null);

  // Ao sair da edição (Enter, Esc ou Cancelar), o foco volta para o lápis da mesma linha.
  useEffect(() => {
    if (editingId !== null || !renameFocusId.current) return;
    pencilRefs.current[renameFocusId.current]?.focus();
    renameFocusId.current = null;
  }, [editingId]);

  const criar = async () => {
    const name = newName.trim();
    if (!name || creating) return;
    setCreating(true);
    const ws = await createWorkspace(name, newEmoji);
    setCreating(false);
    if (ws) {
      setActiveWorkspace(ws.id);
      setCreateOpen(false);
    }
  };

  const startRename = (ws: Workspace) => {
    renameFocusId.current = ws.id;
    setEditingId(ws.id);
    setEditName(ws.name);
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditName('');
  };

  const renomear = async () => {
    const id = editingId;
    const name = editName.trim();
    if (!id || !name) return;
    const current = workspaces.find((ws) => ws.id === id);
    if (current?.name === name) {
      cancelRename();
      return;
    }
    setRenaming(true);
    const ok = await updateWorkspace(id, name);
    setRenaming(false);
    // Fecha só o editor da linha salva, se ele ainda estiver aberto.
    if (ok) setEditingId((cur) => (cur === id ? null : cur));
  };

  const dropWorkspace = async (workspaceId: string, targetId: string) => {
    if (isReordering || workspaceId === targetId) return;
    const next = workspaces.map(({ id }) => id);
    const from = next.indexOf(workspaceId);
    const to = next.indexOf(targetId);
    if (from < 0 || to < 0) return;
    next.splice(from, 1);
    next.splice(to, 0, workspaceId);
    if (activeWorkspaceId) setActiveWorkspace(activeWorkspaceId);
    await reorderWorkspaces(next);
  };

  const startWorkspaceDrag = (event: React.PointerEvent<HTMLButtonElement>, workspaceId: string) => {
    const list = panelListRef.current;
    if (!list || isReordering || settlingDrag.current || !event.isPrimary || event.button !== 0) return;
    const listTop = list.getBoundingClientRect().top;
    const slots = Array.from(list.querySelectorAll<HTMLElement>('[data-workspace-id]'), (row) => {
      const { top, height } = row.getBoundingClientRect();
      return { id: row.dataset.workspaceId!, top: top - listTop, height };
    });
    const from = slots.findIndex(({ id }) => id === workspaceId);
    if (from < 0) return;
    pointerDrag.current = {
      workspaceId, pointerId: event.pointerId, startY: event.clientY - listTop, slots, from, active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const getDragPreview = (drag: NonNullable<typeof pointerDrag.current>, clientY: number): DragPreview => {
    const source = drag.slots[drag.from];
    const listTop = panelListRef.current?.getBoundingClientRect().top ?? 0;
    const offset = clientY - listTop - drag.startY;
    const center = source.top + source.height / 2 + offset;
    // As posições pertencem às linhas fixas, então o alvo não oscila quando os cartões deslizam.
    const next = drag.slots.findIndex((slot) => center < slot.top + slot.height);
    const to = next < 0 ? drag.slots.length - 1 : next;
    const target = drag.slots[to];
    const destination = target.top - source.top + (to > drag.from ? target.height - source.height : 0);
    return { workspaceId: drag.workspaceId, targetId: target.id, from: drag.from, to, offset, destination, height: source.height, settling: false };
  };

  const moveWorkspaceDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const preview = getDragPreview(drag, event.clientY);
    if (!drag.active && Math.abs(preview.offset) < 6) return;
    event.preventDefault();
    drag.active = true;
    setDragPreview(preview);
  };

  const finishWorkspaceDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pointerDrag.current = null;
    if (!drag.active) return;

    const preview = getDragPreview(drag, event.clientY);
    const bounds = panelListRef.current?.getBoundingClientRect();
    const dropped = event.type === 'pointerup' && !!bounds
      && event.clientX >= bounds.left && event.clientX <= bounds.right
      && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
    const destination = dropped ? preview.destination : 0;
    setDragPreview({
      ...preview,
      to: dropped ? preview.to : preview.from,
      offset: destination,
      destination,
      settling: true,
    });
    settlingDrag.current = true;
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
    settleTimer.current = window.setTimeout(async () => {
      if (dropped) await dropWorkspace(drag.workspaceId, preview.targetId);
      setDragPreview(null);
      settlingDrag.current = false;
    }, duration);
  };

  const moveWorkspaceByKeyboard = (workspaceId: string, direction: -1 | 1) => {
    if (pointerDrag.current || settlingDrag.current) return;
    const index = workspaces.findIndex(({ id }) => id === workspaceId);
    const target = workspaces[index + direction];
    if (index >= 0 && target) dropWorkspace(workspaceId, target.id);
  };

  const excluir = async () => {
    if (!toDelete) return;
    const { id } = toDelete;
    const wasActive = id === activeWorkspaceId;
    const next = workspaces.find((ws) => ws.id !== id);
    const index = workspaces.findIndex((ws) => ws.id === id);
    const neighbor = workspaces[index + 1] ?? workspaces[index - 1];
    setDeleting(true);
    const ok = await deleteWorkspace(id);
    setDeleting(false);
    if (!ok) return;
    deletedRef.current = true;
    afterDeleteFocusId.current = neighbor?.id ?? null;
    // Excluir o painel ativo passa a seleção para o primeiro que sobrou.
    if (wasActive && next) setActiveWorkspace(next.id);
    if (editingId === id) cancelRename();
    setDeleteOpen(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Painéis</CardTitle>
        <CardDescription>
          Cada painel tem o próprio snippet, pixel, webhooks e preview. O painel ativo é o que aparece nas telas; troque por aqui ou pela barra lateral.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Dialog
          open={createOpen}
          onOpenChange={(open) => {
            if (creating) return;
            if (open) {
              setNewName('');
              setNewEmoji(null);
            }
            setCreateOpen(open);
          }}
        >
          <DialogTrigger asChild>
            <Button ref={createButtonRef} type="button" className="gap-2">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Novo painel
            </Button>
          </DialogTrigger>
          <DialogContent
            className="sm:max-w-md"
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              newNameRef.current?.focus();
            }}
          >
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void criar();
              }}
            >
              <DialogHeader>
                <DialogTitle>Novo painel</DialogTitle>
              </DialogHeader>
              <div className="flex items-end gap-3">
                <div className="space-y-1">
                  <span className="block text-sm font-medium">Emoji</span>
                  <EmojiPicker value={newEmoji} onChange={setNewEmoji} disabled={creating} label="Escolher emoji do novo painel" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor="new-dashboard-name">Nome</Label>
                  <Input
                    ref={newNameRef}
                    id="new-dashboard-name"
                    autoComplete="off"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    disabled={creating}
                  />
                </div>
              </div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline" disabled={creating}>Cancelar</Button>
                </DialogClose>
                <Button type="submit" disabled={creating || !newName.trim()}>
                  {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Criar painel
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando...
          </div>
        ) : (
          <div ref={panelListRef} className="relative isolate divide-y divide-border/60">
            {workspaces.length > 1 && <div className="flex items-center gap-2 pb-3 last:pb-0">
              <EmojiPicker
                value={overviewEmoji.emoji}
                onChange={overviewEmoji.setEmoji}
                disabled={overviewEmoji.disabled}
                label={`Emoji de ${ALL_PANELS_LABEL}`}
              />
              <span className="truncate text-sm font-medium text-foreground">{ALL_PANELS_LABEL}</span>
              {isOverview && (
                <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-accent-readable">
                  Ativo
                </span>
              )}
            </div>}
            {workspaces.length === 0 && (
              <p className="pt-3 text-sm text-muted-foreground">Nenhum painel ainda. Crie o primeiro acima.</p>
            )}
            {workspaces.map((ws, index) => {
              const active = ws.id === activeWorkspaceId;
              const editing = ws.id === editingId;
              const preview = dragPreview && workspaces[dragPreview.from]?.id === dragPreview.workspaceId
                ? dragPreview
                : null;
              const lifted = preview?.workspaceId === ws.id;
              let offset = 0;
              if (lifted) offset = preview.offset;
              else if (preview && index > preview.from && index <= preview.to) offset = -preview.height;
              else if (preview && index < preview.from && index >= preview.to) offset = preview.height;


              return (
                <div
                  key={ws.id}
                  data-workspace-id={ws.id}
                  className="relative py-1"
                >
                  {lifted && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-1 rounded-lg border border-dashed border-primary/30 bg-primary/5 shadow-inner motion-safe:transition-transform motion-safe:duration-200"
                      style={{ height: preview.height - 8, transform: `translateY(${preview.destination}px)` }}
                    />
                  )}
                  <div
                    className={`relative flex min-h-12 items-center gap-2 rounded-lg bg-card py-2 ${lifted ? 'z-20 shadow-lg ring-1 ring-border' : ''} ${preview && (!lifted || preview.settling) ? 'motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out' : ''}`}
                    style={preview ? {
                      transform: `translateY(${offset}px) scale(${lifted && !preview.settling ? 1.035 : 1})`,
                      zIndex: lifted ? 20 : offset !== 0 ? 10 : undefined,
                    } : undefined}
                  >
                    {editing ? (
                      <form
                        className="flex min-w-0 flex-1 items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          renomear();
                        }}
                      >
                        <MaskedInput
                          kind="workspace"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape' && !renaming) cancelRename();
                          }}
                          placeholder="Novo nome"
                          aria-label={`Novo nome para ${mask('workspace', ws.name)}`}
                          className="h-9 min-w-0 flex-1"
                          autoFocus
                        />
                        <Button
                          type="submit"
                          size="icon"
                          variant="ghost"
                          className="h-9 w-9 shrink-0"
                          disabled={renaming || !editName.trim()}
                          aria-label="Salvar nome"
                          title="Salvar"
                        >
                          {renaming ? <Loader2 className="animate-spin" /> : <Check />}
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-9 w-9 shrink-0"
                          onClick={cancelRename}
                          disabled={renaming}
                          aria-label="Cancelar"
                          title="Cancelar"
                        >
                          <X />
                        </Button>
                      </form>
                    ) : (
                      <>
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <EmojiPicker value={ws.emoji} onChange={(emoji) => updateWorkspaceEmoji(ws.id, emoji)} label={`Emoji do painel ${mask('workspace', ws.name)}`} />
                          <span className="truncate text-sm font-medium text-foreground">{mask('workspace', ws.name)}</span>
                          {active && (
                            <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-accent-readable">
                              Ativo
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!active && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 px-3 text-xs"
                              onClick={() => setActiveWorkspace(ws.id)}
                              aria-label={`Usar o painel ${mask('workspace', ws.name)}`}
                            >
                              Usar
                            </Button>
                          )}
                          <Button
                            ref={(el) => {
                              pencilRefs.current[ws.id] = el;
                            }}
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            onClick={() => startRename(ws)}
                            disabled={renaming}
                            aria-label={`Renomear ${mask('workspace', ws.name)}`}
                            title="Renomear"
                          >
                            <Pencil strokeWidth={1.5} />
                          </Button>
                          {workspaces.length > 1 && <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 cursor-grab touch-none select-none active:cursor-grabbing"
                            aria-disabled={isReordering}
                            onPointerDown={(event) => startWorkspaceDrag(event, ws.id)}
                            onPointerMove={moveWorkspaceDrag}
                            onPointerUp={finishWorkspaceDrag}
                            onPointerCancel={finishWorkspaceDrag}
                            onLostPointerCapture={finishWorkspaceDrag}
                            onKeyDown={(event) => {
                              if (event.key === 'ArrowUp') {
                                event.preventDefault();
                                moveWorkspaceByKeyboard(ws.id, -1);
                              } else if (event.key === 'ArrowDown') {
                                event.preventDefault();
                                moveWorkspaceByKeyboard(ws.id, 1);
                              }
                            }}
                            aria-label={`Reordenar ${mask('workspace', ws.name)}, posição ${index + 1} de ${workspaces.length}`}
                            title="Arraste para reordenar ou use as setas do teclado"
                          >
                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                              <path d="m9 5 3-3 3 3m-12 3h18M3 12h18M3 16h18m-12 3 3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </Button>}
                          <Button
                            ref={(el) => {
                              trashRefs.current[ws.id] = el;
                            }}
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 hover:text-destructive"
                            onClick={() => {
                              deletedRef.current = false;
                              setToDelete(ws);
                              setDeleteOpen(true);
                            }}
                            aria-label={`Excluir ${mask('workspace', ws.name)}`}
                            title="Excluir"
                          >
                            <Trash2 strokeWidth={1.5} />
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open && deleting) return;
          setDeleteOpen(open);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // Sem AlertDialogTrigger o Radix não sabe para onde voltar o foco.
            e.preventDefault();
            if (!deletedRef.current) {
              if (toDelete) trashRefs.current[toDelete.id]?.focus();
            } else if (afterDeleteFocusId.current) {
              trashRefs.current[afterDeleteFocusId.current]?.focus();
            } else {
              createButtonRef.current?.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir o painel "{mask('workspace', toDelete?.name)}"?</AlertDialogTitle>
            <AlertDialogDescription>
              As vendas, os dados de rastreamento e as integrações deste painel serão apagados. O snippet para de
              rastrear e os webhooks deixam de ser aceitos. Não dá para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Mantém o diálogo aberto até a exclusão terminar.
                e.preventDefault();
                excluir();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? 'Excluindo...' : 'Excluir'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
