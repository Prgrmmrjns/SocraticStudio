"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  Activity,
  BatteryCharging,
  Calendar as CalendarIcon,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Copy,
  Download,
  FileText,
  Footprints,
  Heart,
  ImagePlus,
  Loader2,
  Mic,
  Moon,
  Plus,
  RefreshCw,
  Save,
  Send,
  Square,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { MarkdownViewer } from "@/components/MarkdownViewer";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import {
  fetchCurrentWeek,
  fetchJournalDay,
  fetchJournalDays,
  fetchJournalWeeks,
  importLatestWeeklyVideo,
  saveJournalDay,
  saveWeeklyJournal,
  syncJournalPhotos,
  transcribeWeeklyVideo,
  uploadJournalPhoto,
  uploadWeeklyVideo,
  type JournalDayDetail,
  type JournalDaySummary,
  type JournalPhotoItem,
  type WeeklyJournalEntry,
} from "@/lib/studioApi";

// ---------------------------------------------------------------------------
// Date Utilities (local calendar time — never UTC-shifted)
// ---------------------------------------------------------------------------

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

function addDays(iso: string, delta: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + delta);
  return toLocalIsoDate(d);
}

function isoMonthOf(iso: string): string {
  return iso.slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y || 2026, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatLongDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y || 2026, (m || 1) - 1, 1);
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function formatShortRange(start: string, end: string): string {
  if (!start) return "";
  const s = parseIsoDate(start);
  const sStr = s.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (!end) return sStr;
  const e = parseIsoDate(end);
  if (s.getMonth() === e.getMonth()) {
    return `${sStr}–${e.getDate()}`;
  }
  const eStr = e.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${sStr}–${eStr}`;
}

function getMondayOfWeek(iso: string): string {
  const d = parseIsoDate(iso);
  const mondayOffset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - mondayOffset);
  return toLocalIsoDate(d);
}

function getWeekDates(iso: string): string[] {
  const mon = getMondayOfWeek(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
}

function getMonthGridCells(month: string): Array<string | null> {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y || 2026, (m || 1) - 1, 1);
  const daysInMonth = new Date(y || 2026, m || 1, 0).getDate();
  const leadingBlanks = (first.getDay() + 6) % 7;
  const cells: Array<string | null> = Array.from({ length: leadingBlanks }, () => null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${month}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function formatDurationSeconds(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function resolvePhotoUrl(photo: JournalPhotoItem): string {
  if (photo.url) return photo.url;
  return `/api/studio/journal/media/${photo.rel_path
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")}`;
}

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type JournalTab = "daily" | "weekly";

// ---------------------------------------------------------------------------
// Main Journal Page
// ---------------------------------------------------------------------------

export default function JournalPage() {
  const { canSendDirect, sendToChat } = useAntigravityBridge();

  const todayIso = useMemo(() => toLocalIsoDate(new Date()), []);
  const [activeTab, setActiveTab] = useState<JournalTab>("daily");

  // --- Daily State ---
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [calendarMode, setCalendarMode] = useState<"week" | "month">("week");
  const [calendarMonth, setCalendarMonth] = useState<string>(() => isoMonthOf(todayIso));
  const [daysByDate, setDaysByDate] = useState<Record<string, JournalDaySummary>>({});
  const fetchedMonthsRef = useRef<Set<string>>(new Set());

  const [dayDetail, setDayDetail] = useState<JournalDayDetail | null>(null);
  const [dayLoading, setDayLoading] = useState<boolean>(true);
  const [dayError, setDayError] = useState<string | null>(null);

  const [highlight, setHighlight] = useState<string>("");
  const [grateful, setGrateful] = useState<string>("");
  const [tomorrow, setTomorrow] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [notesPreview, setNotesPreview] = useState<boolean>(false);

  const [savingDay, setSavingDay] = useState<boolean>(false);
  const [daySavedAt, setDaySavedAt] = useState<number | null>(null);
  const [daySaveError, setDaySaveError] = useState<string | null>(null);

  const [uploadingPhoto, setUploadingPhoto] = useState<boolean>(false);
  const [syncingPhotos, setSyncingPhotos] = useState<boolean>(false);
  const [photoStatusMsg, setPhotoStatusMsg] = useState<string | null>(null);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState<boolean>(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  // --- Weekly State ---
  const [weeks, setWeeks] = useState<WeeklyJournalEntry[]>([]);
  const [selectedWeekId, setSelectedWeekId] = useState<string>("");
  const [weeksLoading, setWeeksLoading] = useState<boolean>(false);
  const [weeksError, setWeeksError] = useState<string | null>(null);

  const [weekGoals, setWeekGoals] = useState<string[]>(["", "", ""]);
  const [weekKeepInMind, setWeekKeepInMind] = useState<string[]>([""]);
  const [weekLookBack, setWeekLookBack] = useState<string>("");
  const [lookBackPreview, setLookBackPreview] = useState<boolean>(false);

  const [savingWeek, setSavingWeek] = useState<boolean>(false);
  const [weekSavedAt, setWeekSavedAt] = useState<number | null>(null);
  const [weekActionMsg, setWeekActionMsg] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [importingVideo, setImportingVideo] = useState<boolean>(false);
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [transcriptOpen, setTranscriptOpen] = useState<boolean>(false);
  const [copiedTranscript, setCopiedTranscript] = useState<boolean>(false);

  // --- In-App Video Recorder State ---
  const [recorderOpen, setRecorderOpen] = useState<boolean>(false);
  const [recorderState, setRecorderState] = useState<
    "idle" | "ready" | "recording" | "uploading" | "error"
  >("idle");
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // --- Direct Chat State ---
  const [reviewFeedback, setReviewFeedback] = useState<"sent" | "copied" | null>(null);
  const [sendingReview, setSendingReview] = useState<boolean>(false);

  // -------------------------------------------------------------------------
  // URL Hash Sync (#weekly)
  // -------------------------------------------------------------------------

  useEffect(() => {
    const syncFromLocation = () => {
      const hash = window.location.hash.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      if (hash === "#weekly" || params.get("tab") === "weekly") {
        setActiveTab("weekly");
      } else if (hash === "#daily" || params.get("tab") === "daily") {
        setActiveTab("daily");
      }
      const qDate = params.get("date");
      if (qDate && /^\d{4}-\d{2}-\d{2}$/.test(qDate)) {
        setSelectedDate(qDate);
        setCalendarMonth(isoMonthOf(qDate));
      }
    };
    syncFromLocation();
    window.addEventListener("hashchange", syncFromLocation);
    return () => window.removeEventListener("hashchange", syncFromLocation);
  }, []);

  const switchTab = useCallback((next: JournalTab) => {
    setActiveTab(next);
    if (typeof window !== "undefined") {
      const targetHash = next === "weekly" ? "#weekly" : "";
      const nextUrl = `${window.location.pathname}${window.location.search}${targetHash}`;
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  // -------------------------------------------------------------------------
  // Fetch Month Summaries
  // -------------------------------------------------------------------------

  const loadMonthDays = useCallback(async (month: string, force = false) => {
    if (!force && fetchedMonthsRef.current.has(month)) return;
    fetchedMonthsRef.current.add(month);
    try {
      const res = await fetchJournalDays(month);
      setDaysByDate((prev) => {
        const next = { ...prev };
        for (const item of res.days || []) {
          next[item.date] = item;
        }
        return next;
      });
    } catch {
      fetchedMonthsRef.current.delete(month);
    }
  }, []);

  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);
  const monthGridCells = useMemo(() => getMonthGridCells(calendarMonth), [calendarMonth]);

  useEffect(() => {
    const monthsNeeded = new Set<string>([calendarMonth, isoMonthOf(selectedDate)]);
    for (const d of weekDates) {
      monthsNeeded.add(isoMonthOf(d));
    }
    for (const m of monthsNeeded) {
      void loadMonthDays(m);
    }
  }, [calendarMonth, selectedDate, weekDates, loadMonthDays]);

  // -------------------------------------------------------------------------
  // Fetch Selected Day
  // -------------------------------------------------------------------------

  const loadDay = useCallback(async (isoDate: string) => {
    setDayLoading(true);
    setDayError(null);
    setDaySaveError(null);
    setDaySavedAt(null);
    setLightboxIndex(null);
    try {
      const detail = await fetchJournalDay(isoDate);
      setDayDetail(detail);
      setHighlight(detail.highlight ?? "");
      setGrateful(detail.grateful ?? "");
      setTomorrow(detail.tomorrow ?? "");
      setNotes(detail.notes ?? "");
    } catch (err) {
      setDayError(err instanceof Error ? err.message : "Failed to load journal entry");
    } finally {
      setDayLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDay(selectedDate);
  }, [selectedDate, loadDay]);

  const handleSelectDate = useCallback((isoDate: string) => {
    setSelectedDate(isoDate);
    setCalendarMonth(isoMonthOf(isoDate));
  }, []);

  const isDayDirty = useMemo(() => {
    if (!dayDetail) return false;
    return (
      highlight !== (dayDetail.highlight ?? "") ||
      grateful !== (dayDetail.grateful ?? "") ||
      tomorrow !== (dayDetail.tomorrow ?? "") ||
      notes !== (dayDetail.notes ?? "")
    );
  }, [dayDetail, highlight, grateful, tomorrow, notes]);

  const handleSaveDay = useCallback(async () => {
    if (savingDay) return;
    setSavingDay(true);
    setDaySaveError(null);
    try {
      const saved = await saveJournalDay(selectedDate, {
        highlight,
        grateful,
        tomorrow,
        notes,
      });
      setDayDetail(saved);
      setHighlight(saved.highlight ?? highlight);
      setGrateful(saved.grateful ?? grateful);
      setTomorrow(saved.tomorrow ?? tomorrow);
      setNotes(saved.notes ?? notes);
      setDaySavedAt(Date.now());

      const hasRefl = Boolean(
        (saved.highlight ?? highlight).trim() ||
          (saved.grateful ?? grateful).trim() ||
          (saved.tomorrow ?? tomorrow).trim(),
      );
      const hasNote = Boolean((saved.notes ?? notes).trim());
      setDaysByDate((prev) => ({
        ...prev,
        [selectedDate]: {
          ...(prev[selectedDate] ?? {
            date: selectedDate,
            photo_count: saved.photos?.length ?? 0,
          }),
          date: selectedDate,
          has_reflection: hasRefl,
          has_note: hasNote,
          photo_count: saved.photos?.length ?? prev[selectedDate]?.photo_count ?? 0,
        },
      }));
    } catch (err) {
      setDaySaveError(err instanceof Error ? err.message : "Failed to save entry");
    } finally {
      setSavingDay(false);
    }
  }, [savingDay, selectedDate, highlight, grateful, tomorrow, notes]);

  useEffect(() => {
    if (!daySavedAt) return;
    const t = setTimeout(() => setDaySavedAt(null), 2800);
    return () => clearTimeout(t);
  }, [daySavedAt]);

  // -------------------------------------------------------------------------
  // Photos Upload & Sync & Lightbox
  // -------------------------------------------------------------------------

  const handleUploadPhotoFiles = useCallback(
    async (files: FileList | File[]) => {
      const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length === 0) {
        setPhotoStatusMsg("Please choose an image file.");
        return;
      }
      setUploadingPhoto(true);
      setPhotoStatusMsg(null);
      try {
        const added: JournalPhotoItem[] = [];
        for (const file of imageFiles) {
          const res = await uploadJournalPhoto(selectedDate, file);
          if (res.photo) added.push(res.photo);
        }
        if (added.length > 0) {
          setDayDetail((prev) =>
            prev
              ? {
                  ...prev,
                  exists: true,
                  photos: [...prev.photos, ...added],
                }
              : prev,
          );
          setDaysByDate((prev) => ({
            ...prev,
            [selectedDate]: {
              ...(prev[selectedDate] ?? {
                date: selectedDate,
                has_note: false,
                has_reflection: false,
                photo_count: 0,
              }),
              photo_count: (prev[selectedDate]?.photo_count ?? 0) + added.length,
            },
          }));
          setPhotoStatusMsg(
            added.length === 1 ? "Photo added." : `${added.length} photos added.`,
          );
        }
      } catch (err) {
        setPhotoStatusMsg(
          err instanceof Error ? err.message : "Failed to upload photo",
        );
      } finally {
        setUploadingPhoto(false);
        if (photoInputRef.current) photoInputRef.current.value = "";
      }
    },
    [selectedDate],
  );

  const handleSyncPhotos = useCallback(async () => {
    if (syncingPhotos) return;
    setSyncingPhotos(true);
    setPhotoStatusMsg(null);
    try {
      const res = await syncJournalPhotos();
      setPhotoStatusMsg(res.message || (res.ran ? "Photos synced." : "No sync script found."));
      await loadDay(selectedDate);
      await loadMonthDays(isoMonthOf(selectedDate), true);
    } catch (err) {
      setPhotoStatusMsg(err instanceof Error ? err.message : "Photo sync failed");
    } finally {
      setSyncingPhotos(false);
    }
  }, [syncingPhotos, loadDay, loadMonthDays, selectedDate]);

  const handleDropPhotos = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDraggingPhoto(false);
      if (e.dataTransfer?.files?.length) {
        void handleUploadPhotoFiles(e.dataTransfer.files);
      }
    },
    [handleUploadPhotoFiles],
  );

  const photos = dayDetail?.photos ?? [];

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxIndex(null);
      } else if (e.key === "ArrowRight" && photos.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % photos.length));
      } else if (e.key === "ArrowLeft" && photos.length > 1) {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + photos.length) % photos.length,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxIndex, photos.length]);

  // -------------------------------------------------------------------------
  // Weekly Data & Editing
  // -------------------------------------------------------------------------

  const hydrateWeekForm = useCallback((entry: WeeklyJournalEntry) => {
    const goals = entry.goals?.length ? [...entry.goals] : ["", "", ""];
    while (goals.length < 3) goals.push("");
    setWeekGoals(goals);
    setWeekKeepInMind(entry.keep_in_mind?.length ? [...entry.keep_in_mind] : [""]);
    setWeekLookBack(entry.look_back ?? "");
    setWeekSavedAt(null);
    setWeekActionMsg(null);
  }, []);

  const loadWeeks = useCallback(
    async (preserveSelection = false) => {
      setWeeksLoading(true);
      setWeeksError(null);
      try {
        const [listRes, currentRes] = await Promise.allSettled([
          fetchJournalWeeks(16),
          fetchCurrentWeek(),
        ]);
        const merged: WeeklyJournalEntry[] = [];
        const seen = new Set<string>();

        if (currentRes.status === "fulfilled" && currentRes.value?.week) {
          merged.push(currentRes.value);
          seen.add(currentRes.value.week);
        }
        if (listRes.status === "fulfilled") {
          for (const item of listRes.value) {
            if (item?.week && !seen.has(item.week)) {
              merged.push(item);
              seen.add(item.week);
            }
          }
        }

        if (merged.length === 0 && listRes.status === "rejected" && currentRes.status === "rejected") {
          throw new Error(
            currentRes.reason instanceof Error
              ? currentRes.reason.message
              : "Failed to load weekly journals",
          );
        }

        merged.sort((a, b) => (b.start || b.week).localeCompare(a.start || a.week));
        setWeeks(merged);

        setSelectedWeekId((prev) => {
          const targetId =
            preserveSelection && prev && merged.some((w) => w.week === prev)
              ? prev
              : merged[0]?.week ?? "";
          const chosen = merged.find((w) => w.week === targetId);
          if (chosen) hydrateWeekForm(chosen);
          return targetId;
        });
      } catch (err) {
        setWeeksError(
          err instanceof Error ? err.message : "Failed to load weekly journals",
        );
      } finally {
        setWeeksLoading(false);
      }
    },
    [hydrateWeekForm],
  );

  useEffect(() => {
    void loadWeeks(false);
  }, [loadWeeks]);

  // Workspace reload listener
  useEffect(() => {
    const onChanged = () => {
      fetchedMonthsRef.current.clear();
      setDaysByDate({});
      void loadMonthDays(calendarMonth, true);
      void loadDay(selectedDate);
      void loadWeeks(false);
    };
    window.addEventListener("home:workspace-changed", onChanged);
    window.addEventListener("socratic:workspace-changed", onChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onChanged);
      window.removeEventListener("socratic:workspace-changed", onChanged);
    };
  }, [calendarMonth, selectedDate, loadMonthDays, loadDay, loadWeeks]);

  const activeWeek = useMemo(
    () => weeks.find((w) => w.week === selectedWeekId) ?? weeks[0] ?? null,
    [weeks, selectedWeekId],
  );

  const handleSelectWeek = useCallback(
    (weekId: string) => {
      setSelectedWeekId(weekId);
      const found = weeks.find((w) => w.week === weekId);
      if (found) {
        hydrateWeekForm(found);
        setTranscriptOpen(false);
      }
    },
    [weeks, hydrateWeekForm],
  );

  const patchWeekInList = useCallback((updated: WeeklyJournalEntry) => {
    setWeeks((prev) => {
      const idx = prev.findIndex((w) => w.week === updated.week);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const handleSaveWeek = useCallback(async () => {
    if (!activeWeek || savingWeek) return;
    setSavingWeek(true);
    setWeekActionMsg(null);
    try {
      const cleanGoals = weekGoals.map((g) => g.trim()).filter(Boolean);
      const cleanKeep = weekKeepInMind.map((k) => k.trim()).filter(Boolean);
      const updated = await saveWeeklyJournal(activeWeek.week, {
        goals: cleanGoals,
        keep_in_mind: cleanKeep,
        look_back: weekLookBack,
        start: activeWeek.start,
        end: activeWeek.end,
      });
      patchWeekInList(updated);
      setWeekSavedAt(Date.now());
    } catch (err) {
      setWeekActionMsg({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to save week",
      });
    } finally {
      setSavingWeek(false);
    }
  }, [activeWeek, savingWeek, weekGoals, weekKeepInMind, weekLookBack, patchWeekInList]);

  useEffect(() => {
    if (!weekSavedAt) return;
    const t = setTimeout(() => setWeekSavedAt(null), 2800);
    return () => clearTimeout(t);
  }, [weekSavedAt]);

  // Global Cmd+S / Ctrl+S handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (activeTab === "daily") {
          void handleSaveDay();
        } else {
          void handleSaveWeek();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, handleSaveDay, handleSaveWeek]);

  // -------------------------------------------------------------------------
  // Weekly Video Recording / Import / Transcription
  // -------------------------------------------------------------------------

  const releaseCamera = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore already-stopped recorder
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      releaseCamera();
    };
  }, [releaseCamera]);

  useEffect(() => {
    if (
      recorderOpen &&
      (recorderState === "ready" || recorderState === "recording") &&
      previewVideoRef.current &&
      mediaStreamRef.current &&
      previewVideoRef.current.srcObject !== mediaStreamRef.current
    ) {
      previewVideoRef.current.srcObject = mediaStreamRef.current;
      previewVideoRef.current.play().catch(() => {});
    }
  }, [recorderOpen, recorderState]);

  const openRecorder = useCallback(async () => {
    setRecorderOpen(true);
    setRecorderError(null);
    setRecordingSeconds(0);
    setRecorderState("idle");

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setRecorderState("error");
      setRecorderError(
        "In-app camera recording is unavailable in this view. Record in Photo Booth or QuickTime and use Import Latest Video instead.",
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      mediaStreamRef.current = stream;
      setRecorderState("ready");
      requestAnimationFrame(() => {
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          previewVideoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setRecorderError(
          "Camera or microphone permission was denied. You can record in Photo Booth and click Import Latest Video below.",
        );
      } else if (name === "NotFoundError") {
        setRecorderError(
          "No camera or microphone was detected. Record on another device or Photo Booth and use Import Latest Video.",
        );
      } else {
        setRecorderError(
          "Could not start camera preview here. Use Import Latest Video to pull your newest Photo Booth or Movies recording.",
        );
      }
      setRecorderState("error");
    }
  }, []);

  const closeRecorder = useCallback(() => {
    releaseCamera();
    setRecorderOpen(false);
    setRecorderState("idle");
    setRecorderError(null);
    setRecordingSeconds(0);
  }, [releaseCamera]);

  const startRecording = useCallback(() => {
    const stream = mediaStreamRef.current;
    if (!stream || typeof MediaRecorder === "undefined") {
      setRecorderState("error");
      setRecorderError(
        "MediaRecorder is not supported here. Please use Import Latest Video instead.",
      );
      return;
    }

    recordedChunksRef.current = [];
    const candidateTypes = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    const mimeType = candidateTypes.find((t) => MediaRecorder.isTypeSupported(t));

    try {
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (!activeWeek) return;
        const chunks = recordedChunksRef.current;
        if (chunks.length === 0) {
          closeRecorder();
          return;
        }
        setRecorderState("uploading");
        try {
          const finalType = recorder.mimeType || mimeType || "video/webm";
          const ext = finalType.includes("mp4") ? "mp4" : "webm";
          const blob = new Blob(chunks, { type: finalType });
          const res = await uploadWeeklyVideo(
            activeWeek.week,
            blob,
            `${todayIso}-${activeWeek.week}.${ext}`,
          );
          if (res.entry) {
            patchWeekInList(res.entry);
          } else if (res.video_url) {
            patchWeekInList({
              ...activeWeek,
              video_url: res.video_url,
              video_rel_path: res.video_rel_path ?? activeWeek.video_rel_path,
            });
          } else {
            await loadWeeks(true);
          }
          setWeekActionMsg({
            tone: "ok",
            text: res.message || "Weekly video saved.",
          });
          closeRecorder();
        } catch (err) {
          setRecorderState("error");
          setRecorderError(
            err instanceof Error ? err.message : "Failed to upload recorded video.",
          );
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500);
      setRecordingSeconds(0);
      setRecorderState("recording");
      recordTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setRecorderState("error");
      setRecorderError(
        err instanceof Error
          ? err.message
          : "Could not start recording. Use Import Latest Video instead.",
      );
    }
  }, [activeWeek, closeRecorder, loadWeeks, patchWeekInList, todayIso]);

  const stopAndSaveRecording = useCallback(() => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
  }, []);

  const handleImportLatestVideo = useCallback(async () => {
    if (!activeWeek || importingVideo) return;
    setImportingVideo(true);
    setWeekActionMsg(null);
    try {
      const res = await importLatestWeeklyVideo(activeWeek.week);
      if (res.entry) {
        patchWeekInList(res.entry);
      } else if (res.video_url) {
        patchWeekInList({
          ...activeWeek,
          video_url: res.video_url,
          video_rel_path: res.video_rel_path ?? activeWeek.video_rel_path,
        });
      } else {
        await loadWeeks(true);
      }
      setWeekActionMsg({
        tone: res.ok === false ? "error" : "ok",
        text: res.message || "Imported latest video.",
      });
      if (recorderOpen && res.ok !== false) {
        closeRecorder();
      }
    } catch (err) {
      setWeekActionMsg({
        tone: "error",
        text: err instanceof Error ? err.message : "No recent video found to import.",
      });
    } finally {
      setImportingVideo(false);
    }
  }, [activeWeek, importingVideo, patchWeekInList, loadWeeks, recorderOpen, closeRecorder]);

  const handleTranscribeVideo = useCallback(async () => {
    if (!activeWeek || transcribing) return;
    setTranscribing(true);
    setWeekActionMsg(null);
    try {
      const res = await transcribeWeeklyVideo(activeWeek.week);
      if (res.entry) {
        patchWeekInList(res.entry);
      } else if (typeof res.transcript === "string") {
        patchWeekInList({ ...activeWeek, transcript: res.transcript });
      } else {
        await loadWeeks(true);
      }
      setTranscriptOpen(true);
      setWeekActionMsg({
        tone: res.ok === false ? "error" : "ok",
        text: res.message || "Transcript updated.",
      });
    } catch (err) {
      setWeekActionMsg({
        tone: "error",
        text: err instanceof Error ? err.message : "Failed to transcribe weekly video.",
      });
    } finally {
      setTranscribing(false);
    }
  }, [activeWeek, transcribing, patchWeekInList, loadWeeks]);

  // -------------------------------------------------------------------------
  // Start Sunday Review in Chat
  // -------------------------------------------------------------------------

  const handleStartSundayReview = useCallback(async () => {
    if (sendingReview) return;
    setSendingReview(true);
    try {
      const cleanGoals = weekGoals.map((g) => g.trim()).filter(Boolean);
      const cleanKeep = weekKeepInMind.map((k) => k.trim()).filter(Boolean);
      const transcriptSnippet = activeWeek?.transcript?.trim()
        ? activeWeek.transcript.trim().slice(0, 750) +
          (activeWeek.transcript.trim().length > 750 ? "…" : "")
        : "";

      const parts: string[] = [
        `Let's run my dialogue-based Sunday weekly review for ${activeWeek?.week || "this week"}${
          activeWeek?.start ? ` (${formatShortRange(activeWeek.start, activeWeek.end)})` : ""
        }.`,
        "Look back on wins & energy (play, power, people) alongside my recent sleep/HRV trends, help me pick next week's main goal, and suggest one small concrete give-back gesture for friends and family.",
      ];
      if (cleanGoals.length > 0) {
        parts.push(`Current week goals: ${cleanGoals.join("; ")}.`);
      }
      if (cleanKeep.length > 0) {
        parts.push(`Keep in mind: ${cleanKeep.join("; ")}.`);
      }
      if (weekLookBack.trim()) {
        parts.push(`Look back notes:\n${weekLookBack.trim().slice(0, 500)}`);
      }
      if (transcriptSnippet) {
        parts.push(`Weekly video transcript excerpt:\n"${transcriptSnippet}"`);
      }

      const mode = await sendToChat(parts.join("\n\n"));
      if (mode === "sent" || mode === "copied") {
        setReviewFeedback(mode);
        setTimeout(() => setReviewFeedback(null), 2600);
      }
    } finally {
      setSendingReview(false);
    }
  }, [activeWeek, sendingReview, sendToChat, weekGoals, weekKeepInMind, weekLookBack]);

  // -------------------------------------------------------------------------
  // Derived Physiology Ribbon for Daily View
  // -------------------------------------------------------------------------

  const metrics = dayDetail?.metrics;
  const hasDayMetrics = Boolean(
    metrics &&
      (metrics.sleep != null ||
        metrics.hrv != null ||
        metrics.body_battery != null ||
        metrics.rhr != null ||
        metrics.steps != null ||
        metrics.bedtime ||
        (metrics.activities && metrics.activities.length > 0)),
  );

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <div className="mx-auto max-w-[1120px] overflow-x-hidden px-3 py-5 sm:px-6 sm:py-7">
      {/* Top Page Header + Daily / Weekly Segmented Control */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-2xl font-semibold tracking-tight text-[#0F172A] sm:text-[28px]">
            Journal
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B] sm:text-sm">
            {activeTab === "daily"
              ? "Sixty-second reflections, notes, and daily photos."
              : "Weekly focus, video reflections, and Sunday check-ins."}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Journal view"
          className="inline-flex shrink-0 items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "daily"}
            onClick={() => switchTab("daily")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              activeTab === "daily"
                ? "bg-white text-[#0F172A] shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            Daily
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "weekly"}
            onClick={() => switchTab("weekly")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
              activeTab === "weekly"
                ? "bg-white text-[#0F172A] shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            Weekly
          </button>
        </div>
      </div>

      {/* ================================================================= */}
      {/* DAILY VIEW                                                        */}
      {/* ================================================================= */}
      {activeTab === "daily" && (
        <div className="space-y-4">
          {/* Date Navigation + 7-Day / Month Calendar Strip Card */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectDate(addDays(selectedDate, -1))}
                  aria-label="Previous day"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] transition hover:border-[#CBD5E1] hover:bg-slate-50 hover:text-[#0F172A]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <div className="relative flex min-w-0 items-center">
                  <button
                    type="button"
                    onClick={() => {
                      const el = dateInputRef.current;
                      if (!el) return;
                      if (typeof el.showPicker === "function") {
                        el.showPicker();
                      } else {
                        el.focus();
                        el.click();
                      }
                    }}
                    className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-sm font-semibold text-[#0F172A] transition hover:border-[#E2E8F0] hover:bg-[#FAFAF8] sm:text-base"
                    title="Pick a date"
                  >
                    <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-[#1E3A5F]" />
                    <span className="truncate font-serif-editorial">
                      {formatLongDate(selectedDate)}
                    </span>
                  </button>
                  <input
                    ref={dateInputRef}
                    type="date"
                    aria-label="Choose journal date"
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) handleSelectDate(e.target.value);
                    }}
                    className="sr-only"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectDate(addDays(selectedDate, 1))}
                  aria-label="Next day"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] transition hover:border-[#CBD5E1] hover:bg-slate-50 hover:text-[#0F172A]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectDate(todayIso)}
                  disabled={selectedDate === todayIso}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                    selectedDate === todayIso
                      ? "border-[#CCFBF1] bg-[#F0FDFA] text-[#0D9488]"
                      : "border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
                  }`}
                >
                  Today
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {calendarMode === "month" && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setCalendarMonth((m) => shiftMonth(m, -1))}
                      aria-label="Previous month"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] transition hover:text-[#0F172A]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="px-1 text-xs font-medium text-[#475569]">
                      {formatMonthLabel(calendarMonth)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCalendarMonth((m) => shiftMonth(m, 1))}
                      aria-label="Next month"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] transition hover:text-[#0F172A]"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setCalendarMode((m) => {
                      const next = m === "week" ? "month" : "week";
                      if (next === "month") setCalendarMonth(isoMonthOf(selectedDate));
                      return next;
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
                >
                  {calendarMode === "week" ? "Month" : "7-Day"}
                  {calendarMode === "week" ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronUp className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>

            {/* 7-Day Strip OR Month Grid */}
            <div className="mt-3">
              <div className="mb-1.5 grid grid-cols-7 gap-1 text-center">
                {WEEKDAY_LABELS.map((wd) => (
                  <div
                    key={wd}
                    className="text-[10px] font-medium uppercase tracking-wider text-[#94A3B8]"
                  >
                    {wd}
                  </div>
                ))}
              </div>

              {calendarMode === "week" ? (
                <div className="grid grid-cols-7 gap-1">
                  {weekDates.map((iso) => {
                    const summary = daysByDate[iso];
                    const isSelected = iso === selectedDate;
                    const isToday = iso === todayIso;
                    const hasWriting = Boolean(
                      summary?.has_reflection || summary?.has_note,
                    );
                    const hasPhotos = Boolean(summary && summary.photo_count > 0);
                    const dayNum = parseIsoDate(iso).getDate();

                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => handleSelectDate(iso)}
                        className={`flex flex-col items-center justify-center rounded-xl py-1.5 transition ${
                          isSelected
                            ? "bg-[#1E3A5F] text-white shadow-sm"
                            : isToday
                              ? "border border-[#0D9488]/45 bg-[#F0FDFA]/70 text-[#0F172A] hover:bg-[#F0FDFA]"
                              : "border border-transparent bg-[#FAFAF8] text-[#334155] hover:border-[#E2E8F0] hover:bg-slate-50"
                        }`}
                      >
                        <span className="font-mono-code text-xs font-medium tabular-nums sm:text-sm">
                          {dayNum}
                        </span>
                        <span className="mt-1 flex h-2 items-center gap-1">
                          {hasWriting && (
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isSelected ? "bg-[#99F6E4]" : "bg-[#0D9488]"
                              }`}
                              title="Reflection or notes"
                            />
                          )}
                          {hasPhotos && (
                            <Camera
                              className={`h-2.5 w-2.5 ${
                                isSelected ? "text-[#FDBA74]" : "text-[#D95F38]"
                              }`}
                              aria-label="Has photos"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-7 gap-1">
                  {monthGridCells.map((iso, idx) => {
                    if (!iso) {
                      return <div key={`blank-${idx}`} className="h-10" />;
                    }
                    const summary = daysByDate[iso];
                    const isSelected = iso === selectedDate;
                    const isToday = iso === todayIso;
                    const hasWriting = Boolean(
                      summary?.has_reflection || summary?.has_note,
                    );
                    const hasPhotos = Boolean(summary && summary.photo_count > 0);
                    const dayNum = parseIsoDate(iso).getDate();

                    return (
                      <button
                        key={iso}
                        type="button"
                        onClick={() => handleSelectDate(iso)}
                        className={`flex h-10 flex-col items-center justify-center rounded-xl transition ${
                          isSelected
                            ? "bg-[#1E3A5F] text-white shadow-sm"
                            : isToday
                              ? "border border-[#0D9488]/45 bg-[#F0FDFA]/70 text-[#0F172A] hover:bg-[#F0FDFA]"
                              : "border border-transparent bg-[#FAFAF8]/70 text-[#334155] hover:border-[#E2E8F0] hover:bg-slate-50"
                        }`}
                      >
                        <span className="font-mono-code text-xs font-medium tabular-nums">
                          {dayNum}
                        </span>
                        <span className="mt-0.5 flex h-2 items-center gap-1">
                          {hasWriting && (
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isSelected ? "bg-[#99F6E4]" : "bg-[#0D9488]"
                              }`}
                            />
                          )}
                          {hasPhotos && (
                            <Camera
                              className={`h-2.5 w-2.5 ${
                                isSelected ? "text-[#FDBA74]" : "text-[#D95F38]"
                              }`}
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Calm minimal legend */}
              <div className="mt-2.5 flex flex-wrap items-center justify-end gap-3 text-[11px] text-[#94A3B8]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0D9488]" />
                  Notes / reflection
                </span>
                <span className="inline-flex items-center gap-1">
                  <Camera className="h-2.5 w-2.5 text-[#D95F38]" />
                  Photos
                </span>
              </div>
            </div>
          </section>

          {/* Compact Physiological Context Ribbon */}
          {!dayLoading && hasDayMetrics && metrics && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E2E8F0] bg-white/90 px-4 py-2.5 text-xs text-[#475569] shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
                {metrics.sleep != null && (
                  <span className="inline-flex items-center gap-1.5">
                    <Moon className="h-3.5 w-3.5 text-[#1E3A5F]" />
                    <span className="text-[#64748B]">Sleep</span>
                    <span className="font-mono-code font-medium tabular-nums text-[#0F172A]">
                      {metrics.sleep.toFixed(1)}h
                    </span>
                  </span>
                )}
                {metrics.hrv != null && (
                  <span className="inline-flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5 text-[#0D9488]" />
                    <span className="text-[#64748B]">HRV</span>
                    <span className="font-mono-code font-medium tabular-nums text-[#0F172A]">
                      {Math.round(metrics.hrv)}ms
                    </span>
                  </span>
                )}
                {metrics.body_battery != null && (
                  <span className="inline-flex items-center gap-1.5">
                    <BatteryCharging className="h-3.5 w-3.5 text-[#0D9488]" />
                    <span className="text-[#64748B]">Body Battery</span>
                    <span className="font-mono-code font-medium tabular-nums text-[#0F172A]">
                      {Math.round(metrics.body_battery)}
                    </span>
                  </span>
                )}
                {metrics.rhr != null && (
                  <span className="inline-flex items-center gap-1.5">
                    <Heart className="h-3.5 w-3.5 text-[#D95F38]" />
                    <span className="text-[#64748B]">RHR</span>
                    <span className="font-mono-code font-medium tabular-nums text-[#0F172A]">
                      {Math.round(metrics.rhr)} bpm
                    </span>
                  </span>
                )}
                {metrics.steps != null && (
                  <span className="inline-flex items-center gap-1.5">
                    <Footprints className="h-3.5 w-3.5 text-[#64748B]" />
                    <span className="font-mono-code font-medium tabular-nums text-[#0F172A]">
                      {Math.round(metrics.steps).toLocaleString("en-US")}
                    </span>
                    <span className="text-[#64748B]">steps</span>
                  </span>
                )}
              </div>
              <Link
                href="/body"
                className="shrink-0 text-[11px] font-medium text-[#1E3A5F] transition hover:text-[#0D9488]"
              >
                Body trends →
              </Link>
            </div>
          )}

          {dayError ? (
            <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] p-4 text-sm text-[#9A3412]">
              {dayError}
            </div>
          ) : dayLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white py-14 text-sm text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0D9488]" />
              Loading entry…
            </div>
          ) : (
            <>
              {/* 60-Second 3-Line Reflection + Notes Card */}
              <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                      60-Second Reflection
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Three quick lines — keep it light and honest.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {daySavedAt && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#CCFBF1] bg-[#F0FDFA] px-2.5 py-1 text-xs font-medium text-[#0D9488]">
                        <Check className="h-3.5 w-3.5" />
                        Saved
                      </span>
                    )}
                    {!daySavedAt && isDayDirty && (
                      <span className="text-[11px] text-[#64748B]">Unsaved changes</span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveDay()}
                      disabled={savingDay}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#172E4C] disabled:opacity-60"
                    >
                      {savingDay ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save
                      <kbd className="font-mono-code hidden rounded bg-white/15 px-1 py-0.5 text-[10px] leading-none text-white/90 sm:inline-block">
                        ⌘S
                      </kbd>
                    </button>
                  </div>
                </div>

                {daySaveError && (
                  <div className="mb-3 rounded-xl border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-xs text-[#9A3412]">
                    {daySaveError}
                  </div>
                )}

                <div className="space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-[#1E3A5F]">
                      Highlight
                    </span>
                    <input
                      type="text"
                      value={highlight}
                      onChange={(e) => setHighlight(e.target.value)}
                      placeholder="A moment worth remembering from today…"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-[#0D9488]">
                      Grateful for
                    </span>
                    <input
                      type="text"
                      value={grateful}
                      onChange={(e) => setGrateful(e.target.value)}
                      placeholder="Someone or something that made today better…"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-[#D95F38]">
                      Tomorrow
                    </span>
                    <input
                      type="text"
                      value={tomorrow}
                      onChange={(e) => setTomorrow(e.target.value)}
                      placeholder="One thing to focus on or look forward to…"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                    />
                  </label>
                </div>

                {/* Notes Sub-section */}
                <div className="mt-5 border-t border-[#F1F5F9] pt-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-[#64748B]" />
                      <span className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                        Notes
                      </span>
                      {notes.trim().length > 0 && (
                        <span className="font-mono-code text-[11px] text-[#94A3B8]">
                          {wordCount(notes)} words
                        </span>
                      )}
                    </div>

                    <div className="inline-flex rounded-full border border-[#E2E8F0] bg-[#FAFAF8] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setNotesPreview(false)}
                        className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                          !notesPreview
                            ? "bg-white text-[#0F172A] shadow-sm"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Write
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotesPreview(true)}
                        className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                          notesPreview
                            ? "bg-white text-[#0F172A] shadow-sm"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Preview
                      </button>
                    </div>
                  </div>

                  {notesPreview ? (
                    <div className="min-h-[132px] rounded-xl border border-[#E2E8F0] bg-[#FAFAF8]/70 px-4 py-3">
                      <MarkdownViewer content={notes} compact />
                    </div>
                  ) : (
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={5}
                      placeholder="Jot down thoughts, ideas, or moments from the day…"
                      className="w-full resize-y rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-2.5 text-sm leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                    />
                  )}
                </div>
              </section>

              {/* Daily Photos Card */}
              <section
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingPhoto(true);
                }}
                onDragLeave={() => setIsDraggingPhoto(false)}
                onDrop={handleDropPhotos}
                className={`rounded-2xl border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition sm:p-5 ${
                  isDraggingPhoto
                    ? "border-[#0D9488] bg-[#F0FDFA]/40 ring-2 ring-[#0D9488]/20"
                    : "border-[#E2E8F0]"
                }`}
              >
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                      Photos
                    </h2>
                    {photos.length > 0 && (
                      <span className="font-mono-code rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                        {photos.length}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          void handleUploadPhotoFiles(e.target.files);
                        }
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      disabled={uploadingPhoto}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition hover:border-[#CBD5E1] hover:bg-[#FAFAF8] disabled:opacity-60"
                    >
                      {uploadingPhoto ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5 text-[#0D9488]" />
                      )}
                      Upload Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSyncPhotos()}
                      disabled={syncingPhotos}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingPhotos ? "animate-spin text-[#0D9488]" : ""}`}
                      />
                      Sync Photos
                    </button>
                  </div>
                </div>

                {photoStatusMsg && (
                  <p className="mb-3 text-xs text-[#475569]">{photoStatusMsg}</p>
                )}

                {photos.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                    {photos.map((photo, idx) => (
                      <button
                        key={`${photo.rel_path}-${idx}`}
                        type="button"
                        onClick={() => setLightboxIndex(idx)}
                        className="group relative aspect-square overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] text-left transition hover:border-[#CBD5E1] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/40"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={resolvePhotoUrl(photo)}
                          alt={photo.name}
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/45 via-black/10 to-transparent px-2.5 py-1.5 opacity-0 transition group-hover:opacity-100">
                          <span className="block truncate text-[11px] font-medium text-white">
                            {photo.name}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-[#FAFAF8]/70 px-4 py-8 text-center transition hover:border-[#0D9488] hover:bg-[#F0FDFA]/30"
                  >
                    <Camera className="mb-2 h-5 w-5 text-[#94A3B8]" />
                    <span className="text-xs font-medium text-[#475569]">
                      Drop a photo here or click to upload
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Automatically resized and saved to your daily journal.
                    </span>
                  </button>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* WEEKLY VIEW (#weekly)                                             */}
      {/* ================================================================= */}
      {activeTab === "weekly" && (
        <div className="space-y-4">
          {/* Week Selector + Sunday Review CTA Bar */}
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="week-select">
                  Select week
                </label>
                <select
                  id="week-select"
                  value={activeWeek?.week ?? ""}
                  onChange={(e) => handleSelectWeek(e.target.value)}
                  disabled={weeks.length === 0}
                  className="max-w-full rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-[#0F172A] transition focus:border-[#0D9488] focus:outline-none sm:text-sm"
                >
                  {weeks.map((w) => (
                    <option key={w.week} value={w.week}>
                      {w.week}
                      {w.start ? ` · ${formatShortRange(w.start, w.end)}` : ""}
                    </option>
                  ))}
                </select>

                {/* Quick recent week pills on wider screens */}
                <div className="hidden flex-wrap items-center gap-1 md:flex">
                  {weeks.slice(0, 5).map((w) => {
                    const selected = w.week === activeWeek?.week;
                    return (
                      <button
                        key={w.week}
                        type="button"
                        onClick={() => handleSelectWeek(w.week)}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          selected
                            ? "bg-[#1E3A5F] text-white"
                            : "bg-[#FAFAF8] text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
                        }`}
                      >
                        {w.week}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleStartSundayReview()}
                  disabled={sendingReview}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#172E4C] disabled:opacity-60"
                  title={
                    canSendDirect
                      ? "Send your week summary directly to Antigravity chat"
                      : "Copy your Sunday review prompt to paste in chat"
                  }
                >
                  {sendingReview ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : reviewFeedback ? (
                    <Check className="h-3.5 w-3.5 text-[#99F6E4]" />
                  ) : (
                    <Send className="h-3.5 w-3.5 text-[#99F6E4]" />
                  )}
                  {reviewFeedback === "sent"
                    ? "Sent to Chat"
                    : reviewFeedback === "copied"
                      ? "Copied for Chat"
                      : "Start Sunday Review"}
                </button>
              </div>
            </div>
          </section>

          {weeksError ? (
            <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] p-4 text-sm text-[#9A3412]">
              {weeksError}
            </div>
          ) : weeksLoading && !activeWeek ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white py-14 text-sm text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0D9488]" />
              Loading weekly journal…
            </div>
          ) : activeWeek ? (
            <>
              {/* Action / Feedback Banner */}
              {weekActionMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    weekActionMsg.tone === "error"
                      ? "border-[#FED7AA] bg-[#FFF7ED] text-[#9A3412]"
                      : "border-[#CCFBF1] bg-[#F0FDFA] text-[#0F766E]"
                  }`}
                >
                  {weekActionMsg.text}
                </div>
              )}

              {/* Weekly Goals & Keep in Mind Grid */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Main Goals (# Goal) */}
                <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                        Main Goals
                      </h2>
                      <p className="text-xs text-[#64748B]">
                        What matters most in {activeWeek.week}.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWeekGoals((prev) => [...prev, ""])}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
                    >
                      <Plus className="h-3 w-3 text-[#0D9488]" />
                      Add
                    </button>
                  </div>

                  <div className="space-y-2">
                    {weekGoals.map((goal, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="font-mono-code w-5 shrink-0 text-right text-xs font-medium text-[#94A3B8]">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={goal}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWeekGoals((prev) =>
                              prev.map((item, i) => (i === idx ? val : item)),
                            );
                          }}
                          placeholder={`Goal ${idx + 1}…`}
                          className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                        />
                        {weekGoals.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setWeekGoals((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove goal"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#94A3B8] transition hover:bg-slate-100 hover:text-[#475569]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                {/* Keep in Mind (# Keep in mind) */}
                <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                      <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                        Keep in Mind
                      </h2>
                      <p className="text-xs text-[#64748B]">
                        Principles, boundaries, and small reminders.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWeekKeepInMind((prev) => [...prev, ""])}
                      className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
                    >
                      <Plus className="h-3 w-3 text-[#0D9488]" />
                      Add
                    </button>
                  </div>

                  <div className="space-y-2">
                    {weekKeepInMind.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#0D9488]" />
                        <input
                          type="text"
                          value={item}
                          onChange={(e) => {
                            const val = e.target.value;
                            setWeekKeepInMind((prev) =>
                              prev.map((row, i) => (i === idx ? val : row)),
                            );
                          }}
                          placeholder="Something to carry into the week…"
                          className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                        />
                        {weekKeepInMind.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setWeekKeepInMind((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove reminder"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#94A3B8] transition hover:bg-slate-100 hover:text-[#475569]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Look Back (# Look back) + Save Week */}
              <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                      Look Back
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Wins, energy givers, drains, and one thing to adjust.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-full border border-[#E2E8F0] bg-[#FAFAF8] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setLookBackPreview(false)}
                        className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                          !lookBackPreview
                            ? "bg-white text-[#0F172A] shadow-sm"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Write
                      </button>
                      <button
                        type="button"
                        onClick={() => setLookBackPreview(true)}
                        className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                          lookBackPreview
                            ? "bg-white text-[#0F172A] shadow-sm"
                            : "text-[#64748B] hover:text-[#0F172A]"
                        }`}
                      >
                        Preview
                      </button>
                    </div>

                    {weekSavedAt && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#CCFBF1] bg-[#F0FDFA] px-2.5 py-1 text-xs font-medium text-[#0D9488]">
                        <Check className="h-3.5 w-3.5" />
                        Saved
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleSaveWeek()}
                      disabled={savingWeek}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#172E4C] disabled:opacity-60"
                    >
                      {savingWeek ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      Save Week
                      <kbd className="font-mono-code hidden rounded bg-white/15 px-1 py-0.5 text-[10px] leading-none text-white/90 sm:inline-block">
                        ⌘S
                      </kbd>
                    </button>
                  </div>
                </div>

                {lookBackPreview ? (
                  <div className="min-h-[136px] rounded-xl border border-[#E2E8F0] bg-[#FAFAF8]/70 px-4 py-3">
                    <MarkdownViewer content={weekLookBack} compact />
                  </div>
                ) : (
                  <textarea
                    value={weekLookBack}
                    onChange={(e) => setWeekLookBack(e.target.value)}
                    rows={6}
                    placeholder={
                      "- Best moment:\n- Proud of:\n- Energy givers:\n- Energy drains:\n- One thing to change:"
                    }
                    className="w-full resize-y rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-2.5 text-sm leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
                  />
                )}
              </section>

              {/* Weekly Video Card */}
              <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                      Weekly Video
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Talk through your week in 5–10 minutes and transcribe locally.
                    </p>
                  </div>
                  <span className="font-mono-code rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] font-medium text-[#475569]">
                    {activeWeek.week}
                  </span>
                </div>

                {/* Inline Video Player */}
                {activeWeek.video_url && !recorderOpen && (
                  <div className="mb-4 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#0F172A]">
                    <video
                      key={activeWeek.video_url}
                      controls
                      playsInline
                      preload="metadata"
                      src={activeWeek.video_url}
                      className="max-h-[420px] w-full object-contain"
                    />
                  </div>
                )}

                {/* Inline In-App Video Recorder Panel */}
                {recorderOpen && (
                  <div className="mb-4 rounded-xl border border-[#CBD5E1] bg-[#FAFAF8] p-3.5">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CircleDot
                          className={`h-4 w-4 ${
                            recorderState === "recording"
                              ? "animate-pulse text-[#D95F38]"
                              : "text-[#1E3A5F]"
                          }`}
                        />
                        <span className="text-xs font-semibold text-[#0F172A]">
                          {recorderState === "recording"
                            ? `Recording · ${formatDurationSeconds(recordingSeconds)}`
                            : recorderState === "uploading"
                              ? "Saving video…"
                              : recorderState === "error"
                                ? "Camera unavailable"
                                : "Camera ready"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={closeRecorder}
                        aria-label="Close recorder"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#64748B] transition hover:bg-slate-200/70 hover:text-[#0F172A]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {recorderState === "error" ? (
                      <div className="space-y-3 rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-3.5 text-xs text-[#9A3412]">
                        <p className="leading-relaxed">{recorderError}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleImportLatestVideo()}
                            disabled={importingVideo}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#172E4C] disabled:opacity-60"
                          >
                            {importingVideo ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Download className="h-3.5 w-3.5" />
                            )}
                            Import Latest Video
                          </button>
                          <button
                            type="button"
                            onClick={closeRecorder}
                            className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="overflow-hidden rounded-xl bg-[#0F172A]">
                          <video
                            ref={previewVideoRef}
                            autoPlay
                            muted
                            playsInline
                            className="aspect-video max-h-[340px] w-full -scale-x-100 object-cover"
                          />
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {recorderState === "ready" && (
                            <button
                              type="button"
                              onClick={startRecording}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#D95F38] px-4 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#C24E2A]"
                            >
                              <CircleDot className="h-3.5 w-3.5" />
                              Start Recording
                            </button>
                          )}
                          {recorderState === "recording" && (
                            <button
                              type="button"
                              onClick={stopAndSaveRecording}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-4 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#172E4C]"
                            >
                              <Square className="h-3 w-3 fill-current" />
                              Stop &amp; Save
                            </button>
                          )}
                          {recorderState === "uploading" && (
                            <span className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                              Uploading recording…
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={closeRecorder}
                            disabled={recorderState === "uploading"}
                            className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:text-[#0F172A] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Video Action Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void openRecorder()}
                    disabled={recorderOpen && recorderState === "recording"}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#0F172A] transition hover:border-[#CBD5E1] hover:bg-[#FAFAF8] disabled:opacity-50"
                  >
                    <Video className="h-3.5 w-3.5 text-[#D95F38]" />
                    Record Video
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleImportLatestVideo()}
                    disabled={importingVideo}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#0F172A] transition hover:border-[#CBD5E1] hover:bg-[#FAFAF8] disabled:opacity-50"
                  >
                    {importingVideo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-[#1E3A5F]" />
                    )}
                    Import Latest Video
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTranscribeVideo()}
                    disabled={transcribing || !activeWeek.video_url}
                    title={
                      activeWeek.video_url
                        ? "Transcribe this week's video"
                        : "Record or import a video first"
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {transcribing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                    ) : (
                      <Mic className="h-3.5 w-3.5 text-[#0D9488]" />
                    )}
                    {transcribing ? "Transcribing…" : "Transcribe"}
                  </button>
                </div>

                {/* Collapsible Transcript Reader Card */}
                {activeWeek.transcript && activeWeek.transcript.trim().length > 0 && (
                  <div className="mt-4 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FAFAF8]">
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => setTranscriptOpen((o) => !o)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {transcriptOpen ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-[#64748B]" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B]" />
                        )}
                        <span className="text-xs font-semibold text-[#0F172A]">
                          Transcript
                        </span>
                        <span className="font-mono-code text-[11px] text-[#94A3B8]">
                          {wordCount(activeWeek.transcript)} words
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(activeWeek.transcript);
                            setCopiedTranscript(true);
                            setTimeout(() => setCopiedTranscript(false), 2000);
                          } catch {
                            // Ignore clipboard failure
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#475569] transition hover:text-[#0F172A]"
                      >
                        {copiedTranscript ? (
                          <>
                            <Check className="h-3 w-3 text-[#0D9488]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>

                    {transcriptOpen && (
                      <div className="max-h-[380px] overflow-y-auto border-t border-[#E2E8F0] bg-white px-4 py-3.5 text-sm leading-relaxed text-[#334155]">
                        <p className="whitespace-pre-wrap">{activeWeek.transcript.trim()}</p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B]">
              No weekly journal entries found yet.
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* CALM PHOTO LIGHTBOX MODAL                                         */}
      {/* ================================================================= */}
      {lightboxIndex !== null && photos[lightboxIndex] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/80 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[92vh] max-w-[92vw] flex-col items-center"
          >
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Close lightbox"
              className="absolute -right-2 -top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-[#0F172A] shadow-md transition hover:bg-white"
            >
              <X className="h-4 w-4" />
            </button>

            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((prev) =>
                      prev === null ? null : (prev - 1 + photos.length) % photos.length,
                    )
                  }
                  aria-label="Previous photo"
                  className="absolute left-2 top-1/2 z-10 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0F172A] shadow-md transition hover:bg-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((prev) =>
                      prev === null ? null : (prev + 1) % photos.length,
                    )
                  }
                  aria-label="Next photo"
                  className="absolute right-2 top-1/2 z-10 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#0F172A] shadow-md transition hover:bg-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvePhotoUrl(photos[lightboxIndex])}
              alt={photos[lightboxIndex].name}
              className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl"
            />
            <div className="mt-2.5 flex items-center gap-3 rounded-full bg-black/50 px-3.5 py-1 text-xs text-white/90">
              <span className="truncate max-w-[260px] sm:max-w-md">
                {photos[lightboxIndex].name}
              </span>
              {photos.length > 1 && (
                <span className="font-mono-code text-[11px] text-white/70">
                  {lightboxIndex + 1} / {photos.length}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
