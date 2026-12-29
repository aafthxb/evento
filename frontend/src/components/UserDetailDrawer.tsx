"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type TransitionEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Pencil,
  Shield,
  UserMinus,
  UserPlus,
  UserX,
  X,
} from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import {
  PROGRAM_LEVELS,
  STAFF_DESIGNATIONS,
  YEAR_OPTIONS_BY_LEVEL,
  type AccountType,
  type ProgramLevel,
  type StaffDesignation,
} from "@/config/brand";
import {
  ApiError,
  accountsApi,
  type AdminProfileUpdatePayload,
  type RoleAssignment,
} from "@/lib/api";
import {
  emitDataSync,
  useDataSync,
  type DataSyncPayload,
  type DataSyncTopic,
} from "@/lib/dataSync";
import { useCommunitiesDirectory } from "@/lib/useCommunitiesDirectory";

export interface GroupedUser {
  userId: string;
  fullName: string;
  email: string;
  baseRole: string;
  accountType: string;
  isSuperuser: boolean;
  departmentId: string | null;
  departmentName: string;
  avatarUrl: string | null;
  programLevel: string | null;
  yearOfStudy: number | null;
  rollNumber: string | null;
  designation: string | null;
  staffId: string | null;
  phone: string;
  hasRole: boolean;
  /** Active RoleAssignment rows for this user, sorted by role_rank desc, role_name asc, community_name asc */
  roleAssignments: RoleAssignment[];
  /** Highest-rank active RoleAssignment if assigned, else the unassigned placeholder row */
  primaryAssignment: RoleAssignment;
  /** Highest role_rank among active assignments, or -1 if unassigned */
  highestRank: number;
}

export function getUserInitials(fullName: string, email: string): string {
  const cleaned = fullName.trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  const emailName = email.split("@")[0]?.trim();
  return emailName ? emailName.slice(0, 2).toUpperCase() : "U";
}

export function formatAccountTypeLabel(accountType: string): string {
  const normalized = accountType.trim().toLowerCase();
  if (normalized === "staff") return "Staff";
  if (normalized === "student") return "Student";
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : "—";
}

export function formatDesignationLabel(designation: string | null): string | null {
  if (!designation) return null;
  const normalized = designation.trim().toLowerCase();
  if (normalized === "teacher") return "Teacher / Faculty";
  if (normalized === "hod") return "HOD";
  if (normalized === "principal") return "Principal";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function formatYearOfStudy(year: number | null): string | null {
  if (!year || !Number.isFinite(year)) return null;
  if (year === 1) return "1st Year";
  if (year === 2) return "2nd Year";
  if (year === 3) return "3rd Year";
  return `${year}th Year`;
}

export function formatProgramAndYear(
  programLevel: string | null,
  yearOfStudy: number | null
): string {
  const parts: string[] = [];
  if (programLevel && programLevel.trim()) parts.push(programLevel.trim());
  const yearLabel = formatYearOfStudy(yearOfStudy);
  if (yearLabel) parts.push(yearLabel);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export function formatScopeLabel(assignment: RoleAssignment): string {
  return assignment.scope_type === "community"
    ? assignment.community_name || "Community"
    : "Global";
}

export interface UserDetailDrawerProps {
  user: GroupedUser | null;
  isSelf: boolean;
  isAdminUser: boolean;
  canManageRoles?: boolean;
  canEditProfile?: boolean;
  canDeleteAccount?: boolean;
  viewerIsSuperuser?: boolean;
  canModifyAssignment: (a: RoleAssignment) => boolean;
  canAddUserRole: boolean;
  modifiableAssignments: RoleAssignment[];
  revokingAssignmentId: string | null;
  suspendClose: boolean;
  feedbackError?: string | null;
  feedbackNotice?: string | null;
  onDismissFeedback?: () => void;
  onClose: () => void;
  onAddRole: (user: GroupedUser) => void;
  onRevokeAssignment: (assignment: RoleAssignment) => void;
  onDeleteAccount: (target: GroupedUser) => void;
}

const DRAWER_EXIT_FALLBACK_MS = 320;
const SWIPE_CLOSE_THRESHOLD_PX = 110;
const SWIPE_CLOSE_VELOCITY_PX_PER_MS = 0.55;
const SWIPE_FLICK_MIN_PX = 36;
const DRAG_ACTIVATION_SLOP_PX = 6;
const SNAP_BACK_CLEANUP_MS = 260;

interface DragSample {
  y: number;
  t: number;
}

interface ActiveDragGesture {
  active: boolean;
  source: "header" | "body";
  mode: "pending" | "drag" | "scroll";
  startX: number;
  startY: number;
  deltaY: number;
  samples: DragSample[];
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isMobileSheetViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(max-width: 767px)").matches;
}

function isInteractiveDragTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, select, textarea, label, [role='button'], [data-no-sheet-drag]"
    )
  );
}

export function UserDetailDrawer({
  user,
  isSelf,
  isAdminUser,
  canManageRoles: canManageRolesProp,
  canEditProfile,
  canDeleteAccount,
  viewerIsSuperuser = false,
  canModifyAssignment,
  canAddUserRole,
  revokingAssignmentId,
  suspendClose,
  feedbackError,
  feedbackNotice,
  onDismissFeedback,
  onClose,
  onAddRole,
  onRevokeAssignment,
  onDeleteAccount,
}: UserDetailDrawerProps) {
  const toast = useToast();
  const [mounted, setMounted] = useState(false);
  const [renderedUser, setRenderedUser] = useState<GroupedUser | null>(user);
  const [isEntered, setIsEntered] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [localPatch, setLocalPatch] = useState<Partial<GroupedUser> | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLDivElement | null>(null);
  const dragHeaderRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const enterRaf1Ref = useRef<number | null>(null);
  const enterRaf2Ref = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const dragGestureRef = useRef<ActiveDragGesture | null>(null);
  const snapshotRef = useRef({ isSelf, canAddUserRole });

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editAccountType, setEditAccountType] = useState<AccountType>("student");
  const [editDepartmentId, setEditDepartmentId] = useState("");
  const [editProgramLevel, setEditProgramLevel] = useState<ProgramLevel | "">("");
  const [editYearOfStudy, setEditYearOfStudy] = useState<string>("");
  const [editRollNumber, setEditRollNumber] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editDesignation, setEditDesignation] = useState<StaffDesignation | "">("");
  const [editStaffId, setEditStaffId] = useState("");

  const open = Boolean(user);
  const activeUserId = user?.userId ?? null;
  const canEdit = canEditProfile ?? isAdminUser;
  const canDelete = canDeleteAccount ?? isAdminUser;
  const canManageRolesFlag = canManageRolesProp ?? isAdminUser;

  const { communities } = useCommunitiesDirectory({
    enabled: open && canEdit,
  });

  const cancelPendingFrames = useCallback(() => {
    if (enterRaf1Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf1Ref.current);
      enterRaf1Ref.current = null;
    }
    if (enterRaf2Ref.current !== null) {
      window.cancelAnimationFrame(enterRaf2Ref.current);
      enterRaf2Ref.current = null;
    }
  }, []);

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const clearSnapTimer = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const clearDragStyles = useCallback(() => {
    clearSnapTimer();
    dragGestureRef.current = null;
    if (panelRef.current) {
      panelRef.current.style.transition = "";
      panelRef.current.style.transform = "";
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = "";
      backdropRef.current.style.opacity = "";
    }
  }, [clearSnapTimer]);

  const finishClose = useCallback(() => {
    clearExitTimer();
    cancelPendingFrames();
    clearDragStyles();

    const returnFocusEl = previousFocusRef.current;
    const shouldRestoreFocus =
      returnFocusEl &&
      returnFocusEl.isConnected &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        Boolean(panelRef.current?.contains(document.activeElement)));

    isClosingRef.current = false;
    setIsClosing(false);
    setIsEntered(false);
    setRenderedUser(null);
    setLocalPatch(null);
    setIsEditingProfile(false);
    setSavingProfile(false);
    setEditError(null);

    if (shouldRestoreFocus) {
      returnFocusEl.focus({ preventScroll: true });
    }
    previousFocusRef.current = null;
  }, [cancelPendingFrames, clearDragStyles, clearExitTimer]);

  useEffect(() => {
    setMounted(true);
    return () => {
      clearExitTimer();
      cancelPendingFrames();
      clearSnapTimer();
    };
  }, [cancelPendingFrames, clearExitTimer, clearSnapTimer]);

  useEffect(() => {
    if (!user) return;
    snapshotRef.current = { isSelf, canAddUserRole };
    setRenderedUser(user);
  }, [user, isSelf, canAddUserRole]);

  useEffect(() => {
    if (!mounted) return;

    if (open) {
      clearExitTimer();
      cancelPendingFrames();
      clearDragStyles();
      isClosingRef.current = false;
      setIsClosing(false);

      if (!wasOpenRef.current) {
        const activeEl = document.activeElement;
        if (
          activeEl instanceof HTMLElement &&
          !panelRef.current?.contains(activeEl)
        ) {
          previousFocusRef.current = activeEl;
        }
        wasOpenRef.current = true;
        panelRef.current?.focus({ preventScroll: true });
      }

      if (prefersReducedMotion()) {
        setIsEntered(true);
      } else {
        enterRaf1Ref.current = window.requestAnimationFrame(() => {
          enterRaf1Ref.current = null;
          enterRaf2Ref.current = window.requestAnimationFrame(() => {
            enterRaf2Ref.current = null;
            setIsEntered(true);
          });
        });
      }
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      cancelPendingFrames();
      clearExitTimer();
      if (snapTimerRef.current !== null) {
        clearDragStyles();
      }
      isClosingRef.current = true;
      setIsClosing(true);
      setIsEntered(false);

      if (prefersReducedMotion()) {
        finishClose();
      } else {
        exitTimerRef.current = window.setTimeout(() => {
          if (isClosingRef.current) {
            finishClose();
          }
        }, DRAWER_EXIT_FALLBACK_MS);
      }
    }
  }, [mounted, open, clearExitTimer, cancelPendingFrames, clearDragStyles, finishClose]);

  useEffect(() => {
    if (!activeUserId) return;
    setLocalPatch(null);
    setIsEditingProfile(false);
    setSavingProfile(false);
    setEditError(null);
  }, [activeUserId]);

  useEffect(() => {
    if (!feedbackNotice || !onDismissFeedback) return;
    const timer = setTimeout(() => {
      onDismissFeedback();
    }, 4000);
    return () => clearTimeout(timer);
  }, [feedbackNotice, onDismissFeedback]);

  useDataSync(
    ["users", "roles", "communities", "auth"],
    (event: DataSyncPayload) => {
      if (!user) return;
      if (event.userId === user.userId) {
        if (event.deleted) {
          setLocalPatch(null);
          return;
        }
        const patch: Partial<GroupedUser> = {};
        if (event.departmentId !== undefined) patch.departmentId = event.departmentId;
        if (event.departmentName !== undefined) patch.departmentName = event.departmentName;
        const up = event.userPatch;
        if (up) {
          if (up.fullName !== undefined) patch.fullName = up.fullName;
          if (up.email !== undefined) patch.email = up.email;
          if (up.phone !== undefined) patch.phone = up.phone;
          if (up.avatarUrl !== undefined) patch.avatarUrl = up.avatarUrl;
          if (up.accountType !== undefined) patch.accountType = up.accountType;
          if (up.designation !== undefined) patch.designation = up.designation;
          if (up.staffId !== undefined) patch.staffId = up.staffId;
          if (up.programLevel !== undefined) patch.programLevel = up.programLevel;
          if (up.departmentId !== undefined) patch.departmentId = up.departmentId;
          if (up.departmentName !== undefined) patch.departmentName = up.departmentName;
          if (up.yearOfStudy !== undefined) patch.yearOfStudy = up.yearOfStudy;
          if (up.rollNumber !== undefined) patch.rollNumber = up.rollNumber;
          if (up.baseRole !== undefined) patch.baseRole = up.baseRole;
        }
        if (Object.keys(patch).length > 0) {
          setLocalPatch((prev) => ({ ...(prev ?? {}), ...patch }));
        }
        return;
      }

      if (event.topic === "communities" && event.communityId) {
        setLocalPatch((prev) => {
          const current = prev ? { ...user, ...prev } : user;
          const next: Partial<GroupedUser> = { ...(prev ?? {}) };
          let changed = false;

          if (current.departmentId === event.communityId) {
            if (event.deleted) {
              next.departmentId = null;
              next.departmentName = "";
              changed = true;
            } else if (event.communityName !== undefined) {
              next.departmentName = event.communityName;
              changed = true;
            }
          }

          if (current.roleAssignments.some((a) => a.scope_type === "community" && a.scope_id === event.communityId)) {
            if (event.deleted) {
              const remaining = current.roleAssignments.filter(
                (a) => !(a.scope_type === "community" && a.scope_id === event.communityId)
              );
              next.roleAssignments = remaining;
              next.hasRole = remaining.length > 0;
              next.highestRank = remaining.length > 0 ? Math.max(...remaining.map((r) => r.role_rank ?? 0)) : -1;
              changed = true;
            } else if (event.communityName !== undefined) {
              next.roleAssignments = current.roleAssignments.map((a) =>
                a.scope_type === "community" && a.scope_id === event.communityId
                  ? { ...a, community_name: event.communityName ?? a.community_name }
                  : a
              );
              changed = true;
            }
          }

          return changed ? next : prev;
        });
      }
    },
    { enabled: open }
  );

  const activeUser = user ?? renderedUser;
  const displayUser =
    activeUser && localPatch ? { ...activeUser, ...localPatch } : activeUser;
  const isShown = open && isEntered && !isClosing;
  const effectiveIsSelf = user ? isSelf : snapshotRef.current.isSelf;
  const effectiveCanAddUserRole = user
    ? canAddUserRole
    : snapshotRef.current.canAddUserRole;

  const departments = useMemo(
    () =>
      communities
        .filter(
          (c) =>
            c.kind === "department" &&
            (c.is_active || (displayUser?.departmentId && c.id === displayUser.departmentId))
        )
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    [communities, displayUser?.departmentId]
  );

  useEffect(() => {
    setImgFailed(false);
  }, [displayUser?.userId, displayUser?.avatarUrl]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !suspendClose && !savingProfile) {
        if (isEditingProfile) {
          setIsEditingProfile(false);
          setEditError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, suspendClose, savingProfile, isEditingProfile, onClose]);

  const shouldLockScroll = open || isClosing;
  useEffect(() => {
    if (!shouldLockScroll) return;

    const html = document.documentElement;
    const body = document.body;
    const scrollY = window.scrollY || html.scrollTop || body.scrollTop || 0;
    const lockBodyFixed = isMobileSheetViewport();

    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevHtmlScrollBehavior = html.style.scrollBehavior;

    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";

    // On mobile (< 768px), Sidebar is hidden so fixing <body> prevents iOS/Android
    // rubber-banding and background touch scrolling while preserving scroll offset.
    // On desktop, locking <html> alone keeps <aside class="sticky top-0"> visible.
    if (lockBodyFixed) {
      body.style.overflow = "hidden";
      body.style.position = "fixed";
      body.style.top = scrollY > 0 ? `-${scrollY}px` : "0";
      body.style.left = "0";
      body.style.right = "0";
      body.style.width = "100%";
    }

    const lockedContainers: Array<{
      el: HTMLElement;
      overflowY: string;
      overscrollBehaviorY: string;
    }> = [];
    const mainEl = document.querySelector("main");
    if (mainEl instanceof HTMLElement) {
      const computed = window.getComputedStyle(mainEl);
      if (
        (computed.overflowY === "auto" || computed.overflowY === "scroll") &&
        mainEl.scrollHeight > mainEl.clientHeight
      ) {
        lockedContainers.push({
          el: mainEl,
          overflowY: mainEl.style.overflowY,
          overscrollBehaviorY: mainEl.style.overscrollBehaviorY,
        });
        mainEl.style.overflowY = "hidden";
        mainEl.style.overscrollBehaviorY = "none";
      }
    }

    return () => {
      for (const item of lockedContainers) {
        item.el.style.overflowY = item.overflowY;
        item.el.style.overscrollBehaviorY = item.overscrollBehaviorY;
      }

      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.overscrollBehavior = prevBodyOverscroll;

      if (lockBodyFixed) {
        html.style.scrollBehavior = "auto";
        body.style.overflow = prevBodyOverflow;
        body.style.position = prevBodyPosition;
        body.style.top = prevBodyTop;
        body.style.left = prevBodyLeft;
        body.style.right = prevBodyRight;
        body.style.width = prevBodyWidth;
        window.scrollTo(0, scrollY);
        html.style.scrollBehavior = prevHtmlScrollBehavior;
      }
    };
  }, [shouldLockScroll]);

  const swipeStateRef = useRef({
    open,
    suspendClose,
    savingProfile,
    onClose,
  });
  swipeStateRef.current = {
    open,
    suspendClose,
    savingProfile,
    onClose,
  };

  const hasDrawerDom = mounted && Boolean(displayUser);
  useEffect(() => {
    if (!hasDrawerDom) return;
    const panel = panelRef.current;
    const handleEl = dragHandleRef.current;
    const headerEl = dragHeaderRef.current;
    const bodyEl = scrollBodyRef.current;
    if (!panel) return;

    const recordSample = (gesture: ActiveDragGesture, y: number, t: number) => {
      gesture.samples.push({ y, t });
      const cutoff = t - 140;
      while (gesture.samples.length > 2 && gesture.samples[0].t < cutoff) {
        gesture.samples.shift();
      }
    };

    const canStartDrag = () => {
      const s = swipeStateRef.current;
      return (
        s.open &&
        !isClosingRef.current &&
        !s.suspendClose &&
        !s.savingProfile &&
        isMobileSheetViewport()
      );
    };

    const startGesture = (e: TouchEvent, source: "header" | "body") => {
      if (!canStartDrag() || e.touches.length !== 1) return;
      if (isInteractiveDragTarget(e.target)) return;
      if (source === "body" && bodyEl && bodyEl.scrollTop > 0) return;

      clearSnapTimer();
      const touch = e.touches[0];
      const now = e.timeStamp || performance.now();
      dragGestureRef.current = {
        active: true,
        source,
        mode: "pending",
        startX: touch.clientX,
        startY: touch.clientY,
        deltaY: 0,
        samples: [{ y: touch.clientY, t: now }],
      };
    };

    const snapBack = () => {
      dragGestureRef.current = null;
      if (prefersReducedMotion()) {
        clearDragStyles();
        return;
      }
      const backdrop = backdropRef.current;
      if (backdrop) {
        backdrop.style.transition =
          "opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)";
        backdrop.style.opacity = "";
      }
      panel.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translateY(0px)";
      clearSnapTimer();
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        if (!isClosingRef.current) {
          clearDragStyles();
        }
      }, SNAP_BACK_CLEANUP_MS);
    };

    const onHandleTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onHeaderTouchStart = (e: TouchEvent) => startGesture(e, "header");
    const onBodyTouchStart = (e: TouchEvent) => startGesture(e, "body");

    const onTouchMove = (e: TouchEvent) => {
      const gesture = dragGestureRef.current;
      if (!gesture || !gesture.active) return;

      if (e.touches.length !== 1) {
        gesture.active = false;
        if (gesture.mode === "drag" && gesture.deltaY > 0) {
          snapBack();
        } else {
          dragGestureRef.current = null;
        }
        return;
      }

      if (gesture.mode === "scroll") return;

      const touch = e.touches[0];
      const rawDeltaX = touch.clientX - gesture.startX;
      const rawDeltaY = touch.clientY - gesture.startY;
      const now = e.timeStamp || performance.now();

      if (gesture.mode === "pending") {
        if (
          Math.abs(rawDeltaX) < DRAG_ACTIVATION_SLOP_PX &&
          Math.abs(rawDeltaY) < DRAG_ACTIVATION_SLOP_PX
        ) {
          return;
        }

        if (Math.abs(rawDeltaX) > Math.abs(rawDeltaY)) {
          gesture.mode = "scroll";
          return;
        }

        if (gesture.source === "body") {
          if (rawDeltaY < 0 || (bodyEl && bodyEl.scrollTop > 0)) {
            gesture.mode = "scroll";
            return;
          }
        } else if (rawDeltaY <= 0) {
          if (e.cancelable) e.preventDefault();
          return;
        }

        gesture.mode = "drag";
      }

      if (e.cancelable) e.preventDefault();

      const clampedDeltaY = Math.max(0, rawDeltaY);
      gesture.deltaY = clampedDeltaY;
      recordSample(gesture, touch.clientY, now);

      panel.style.transition = "none";
      panel.style.transform = `translateY(${clampedDeltaY}px)`;

      const backdrop = backdropRef.current;
      if (backdrop) {
        const progress = Math.min(1, clampedDeltaY / 320);
        backdrop.style.transition = "none";
        backdrop.style.opacity = String(1 - progress * 0.6);
      }
    };

    const finishGesture = (e: TouchEvent) => {
      const gesture = dragGestureRef.current;
      if (!gesture || !gesture.active) return;
      gesture.active = false;

      if (gesture.mode !== "drag") {
        dragGestureRef.current = null;
        return;
      }

      const deltaY = gesture.deltaY;
      const now = e.timeStamp || performance.now();
      const samples = gesture.samples;
      const last = samples[samples.length - 1];
      const first = samples[0];
      let velocity = 0;
      if (last && first && now - last.t <= 120) {
        const dt = last.t - first.t;
        if (dt > 0) {
          velocity = (last.y - first.y) / dt;
        }
      }

      const shouldClose =
        swipeStateRef.current.open &&
        !isClosingRef.current &&
        !swipeStateRef.current.suspendClose &&
        !swipeStateRef.current.savingProfile &&
        (deltaY >= SWIPE_CLOSE_THRESHOLD_PX ||
          (deltaY >= SWIPE_FLICK_MIN_PX &&
            velocity >= SWIPE_CLOSE_VELOCITY_PX_PER_MS));

      if (shouldClose) {
        dragGestureRef.current = null;
        clearSnapTimer();
        if (prefersReducedMotion()) {
          clearDragStyles();
          swipeStateRef.current.onClose();
          return;
        }
        const backdrop = backdropRef.current;
        if (backdrop) {
          backdrop.style.transition = "";
          backdrop.style.opacity = "";
        }
        panel.style.transition =
          "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
        panel.style.transform = "translateY(100%)";
        swipeStateRef.current.onClose();
      } else if (deltaY > 0) {
        snapBack();
      } else {
        clearDragStyles();
      }
    };

    handleEl?.addEventListener("touchstart", onHandleTouchStart, { passive: true });
    headerEl?.addEventListener("touchstart", onHeaderTouchStart, { passive: true });
    bodyEl?.addEventListener("touchstart", onBodyTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", finishGesture, { passive: true });
    panel.addEventListener("touchcancel", finishGesture, { passive: true });

    return () => {
      handleEl?.removeEventListener("touchstart", onHandleTouchStart);
      headerEl?.removeEventListener("touchstart", onHeaderTouchStart);
      bodyEl?.removeEventListener("touchstart", onBodyTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", finishGesture);
      panel.removeEventListener("touchcancel", finishGesture);
      clearSnapTimer();
    };
  }, [hasDrawerDom, clearDragStyles, clearSnapTimer]);

  if (!mounted || !displayUser) return null;

  const accountTypeLabel = formatAccountTypeLabel(displayUser.accountType);
  const designationLabel = formatDesignationLabel(displayUser.designation);
  const initials = getUserInitials(displayUser.fullName, displayUser.email);
  const showFooterActions = (effectiveCanAddUserRole && canManageRolesFlag) || canDelete;
  const targetIsAdmin =
    displayUser.isSuperuser ||
    displayUser.baseRole === "admin" ||
    displayUser.baseRole === "super_admin" ||
    displayUser.roleAssignments.some(
      (r) =>
        r.scope_type === "global" &&
        (r.role_slug === "admin" || r.role_slug === "super_admin")
    );
  const deleteBlockedReason = effectiveIsSelf
    ? "You cannot delete your own account"
    : displayUser.isSuperuser && !viewerIsSuperuser
      ? "Only a superuser can delete another superuser account"
      : targetIsAdmin && !isAdminUser
        ? "Only an Admin can delete another Admin account"
        : undefined;

  const startEditingProfile = () => {
    const deptById =
      displayUser.departmentId &&
      departments.some((d) => d.id === displayUser.departmentId)
        ? displayUser.departmentId
        : "";
    const deptByName =
      !deptById && displayUser.departmentName.trim()
        ? departments.find(
            (d) =>
              d.name.trim().toLowerCase() ===
                displayUser.departmentName.trim().toLowerCase() ||
              d.slug.trim().toLowerCase() ===
                displayUser.departmentName.trim().toLowerCase()
          )?.id ?? ""
        : "";
    const nextType: AccountType =
      displayUser.accountType.trim().toLowerCase() === "staff" ? "staff" : "student";
    const nextProgram: ProgramLevel | "" =
      displayUser.programLevel === "UG" || displayUser.programLevel === "PG"
        ? displayUser.programLevel
        : "";
    const nextDesig: StaffDesignation | "" =
      displayUser.designation === "teacher" ||
      displayUser.designation === "hod" ||
      displayUser.designation === "principal"
        ? displayUser.designation
        : "";

    setEditFullName(displayUser.fullName);
    setEditAccountType(nextType);
    setEditDepartmentId(deptById || deptByName);
    setEditProgramLevel(nextProgram);
    setEditYearOfStudy(displayUser.yearOfStudy ? String(displayUser.yearOfStudy) : "");
    setEditRollNumber(displayUser.rollNumber || "");
    setEditPhone(displayUser.phone || "");
    setEditDesignation(nextDesig);
    setEditStaffId(displayUser.staffId || "");
    setEditError(null);
    setIsEditingProfile(true);
  };

  const cancelEditingProfile = () => {
    setIsEditingProfile(false);
    setEditError(null);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedName = editFullName.trim();
    const cleanedPhone = editPhone.trim();
    if (cleanedName.length < 2) {
      setEditError("Full name must be at least 2 characters.");
      return;
    }
    if (cleanedPhone && (cleanedPhone.length < 7 || cleanedPhone.length > 20)) {
      setEditError("Phone number must be between 7 and 20 characters.");
      return;
    }

    const parsedYear = editYearOfStudy ? Number(editYearOfStudy) : null;
    const payload: AdminProfileUpdatePayload = {
      full_name: cleanedName,
      account_type: editAccountType,
      department_id: editDepartmentId || null,
      phone: cleanedPhone,
      program_level: editAccountType === "student" ? editProgramLevel || null : null,
      year_of_study:
        editAccountType === "student" && parsedYear && Number.isFinite(parsedYear)
          ? parsedYear
          : null,
      roll_number:
        editAccountType === "student" ? editRollNumber.trim().toUpperCase() || null : null,
      designation: editAccountType === "staff" ? editDesignation || null : null,
      staff_id:
        editAccountType === "staff" ? editStaffId.trim().toUpperCase() || null : null,
    };

    setSavingProfile(true);
    setEditError(null);
    try {
      const updated = await accountsApi.updateProfile(displayUser.userId, payload);
      setLocalPatch((prev) => ({
        ...(prev ?? {}),
        fullName: updated.full_name,
        email: updated.email,
        phone: updated.phone,
        avatarUrl: updated.avatar_url,
        accountType: updated.account_type,
        designation: updated.designation,
        staffId: updated.staff_id,
        programLevel: updated.program_level,
        departmentId: updated.department_id,
        departmentName: updated.department_name,
        yearOfStudy: updated.year_of_study,
        rollNumber: updated.roll_number,
        baseRole: updated.base_role,
      }));
      const topics: DataSyncTopic | readonly DataSyncTopic[] = isSelf
        ? ["users", "auth"]
        : "users";
      emitDataSync(topics, {
        source: "UserDetailDrawer",
        action: "update",
        userId: updated.id,
        departmentId: updated.department_id,
        departmentName: updated.department_name,
        userPatch: {
          fullName: updated.full_name,
          email: updated.email,
          phone: updated.phone,
          avatarUrl: updated.avatar_url,
          accountType: updated.account_type,
          designation: updated.designation,
          staffId: updated.staff_id,
          programLevel: updated.program_level,
          departmentId: updated.department_id,
          departmentName: updated.department_name,
          yearOfStudy: updated.year_of_study,
          rollNumber: updated.roll_number,
          academicLabel: updated.academic_label,
          baseRole: updated.base_role,
        },
      });
      setIsEditingProfile(false);
      toast.success("Profile details updated.");
    } catch (err) {
      setEditError(
        err instanceof ApiError ? err.message : "Failed to update user profile."
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const activeError = editError || feedbackError;
  const activeNotice = feedbackNotice;
  const yearOptions = YEAR_OPTIONS_BY_LEVEL[editProgramLevel || "UG"];

  const handlePanelTransitionEnd = (e: TransitionEvent<HTMLDivElement>) => {
    if (
      e.target === e.currentTarget &&
      e.propertyName === "transform" &&
      isClosingRef.current
    ) {
      finishClose();
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[45] flex items-end md:items-stretch md:justify-end overflow-hidden overscroll-contain ${
        isClosing || !open ? "pointer-events-none" : ""
      }`}
    >
      <div
        ref={backdropRef}
        aria-hidden="true"
        onClick={() => {
          if (!suspendClose && !savingProfile && !isClosing && open) {
            onClose();
          }
        }}
        className={`absolute inset-0 bg-slate-900/25 backdrop-blur-sm overscroll-contain touch-none transition-opacity duration-[180ms] ease-out motion-reduce:transition-none ${
          isShown ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Details for ${displayUser.fullName}`}
        tabIndex={-1}
        onTransitionEnd={handlePanelTransitionEnd}
        className={`relative glass-modal w-full max-h-[90dvh] rounded-t-2xl border-t border-white/60 pb-[env(safe-area-inset-bottom)] md:pb-0 md:h-full md:max-h-none md:w-full md:max-w-md lg:max-w-[460px] md:rounded-none md:rounded-l-xl md:border-t-0 md:border-l flex flex-col overflow-hidden outline-none focus:outline-none will-change-transform transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          isShown
            ? "translate-y-0 md:translate-x-0"
            : "translate-y-full md:translate-y-0 md:translate-x-full"
        }`}
      >
        {/* Mobile sheet handle */}
        <div
          ref={dragHandleRef}
          className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 touch-none"
        >
          <span className="h-1 w-10 rounded-full bg-on-surface-muted/30" aria-hidden="true" />
        </div>

        {/* Sticky Header */}
        <div
          ref={dragHeaderRef}
          className="px-5 py-4 border-b border-border-subtle/80 flex items-start justify-between gap-3 shrink-0 touch-none md:touch-auto"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-full bg-primary-container border border-border-strong text-primary font-label text-label-md font-semibold flex items-center justify-center shrink-0 overflow-hidden">
              {displayUser.avatarUrl && !imgFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={displayUser.avatarUrl}
                  alt={displayUser.fullName}
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                initials
              )}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="font-headline text-headline-md text-on-surface truncate">
                  {displayUser.fullName}
                </h2>
                {effectiveIsSelf && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle text-[10px] font-label text-on-surface-secondary shrink-0">
                    (You)
                  </span>
                )}
              </div>
              <p className="font-mono text-[12px] text-on-surface-muted truncate">
                {displayUser.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close user details"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-surface-subtle text-on-surface-muted hover:text-on-surface transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scoped Feedback Banners */}
        {(activeError || activeNotice) && (
          <div className="px-5 pt-3 flex flex-col gap-2 shrink-0">
            {activeError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
              >
                <span className="min-w-0">{activeError}</span>
                {(editError || onDismissFeedback) && (
                  <button
                    type="button"
                    aria-label="Dismiss message"
                    onClick={() => {
                      setEditError(null);
                      onDismissFeedback?.();
                    }}
                    className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            {activeNotice && (
              <div
                role="status"
                className="px-3.5 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-start justify-between gap-2"
              >
                <span className="min-w-0">{activeNotice}</span>
                {onDismissFeedback && (
                  <button
                    type="button"
                    aria-label="Dismiss message"
                    onClick={() => {
                      onDismissFeedback();
                    }}
                    className="p-0.5 rounded hover:bg-status-live/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Scrollable Body */}
        <div
          ref={scrollBodyRef}
          className="flex-1 overflow-y-auto overscroll-y-contain px-5 py-4 flex flex-col gap-5"
        >
          {/* Status & RBAC Summary Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {displayUser.hasRole ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-status-live-bg border border-status-live/25 text-status-live font-label text-label-sm">
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {displayUser.roleAssignments.length === 1
                    ? "Assigned"
                    : `${displayUser.roleAssignments.length} Roles`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-status-warning-bg border border-status-warning/25 text-status-warning font-label text-label-sm">
                No Role
              </span>
            )}
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface-subtle border border-border-subtle text-on-surface-secondary font-label text-label-sm">
              {accountTypeLabel}
            </span>
            {displayUser.isSuperuser && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-primary-container border border-border-strong text-primary font-label text-label-sm">
                Superuser
              </span>
            )}
            {displayUser.hasRole && displayUser.highestRank >= 0 && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface/80 border border-border-subtle text-on-surface-secondary font-mono text-[11px] tabular-nums">
                Rank {displayUser.highestRank}
              </span>
            )}
          </div>

          {/* Profile Details */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-label text-label-sm text-on-surface-secondary uppercase tracking-wide">
                Profile Details
              </h3>
              {canEdit && !isEditingProfile && (
                <button
                  type="button"
                  onClick={startEditingProfile}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input font-label text-[11px] text-on-surface-secondary hover:border-primary hover:text-primary transition-colors"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                  <span>Edit</span>
                </button>
              )}
            </div>

            {isEditingProfile ? (
              <form
                onSubmit={handleSaveProfile}
                className="rounded-md glass-subtle border border-border-subtle p-4 flex flex-col gap-3"
              >
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="drawer-edit-full-name"
                    className="font-label text-[11px] text-on-surface-secondary"
                  >
                    Full Name
                  </label>
                  <input
                    id="drawer-edit-full-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={150}
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    disabled={savingProfile}
                    className="h-9 px-3 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="drawer-edit-account-type"
                      className="font-label text-[11px] text-on-surface-secondary"
                    >
                      Account Type
                    </label>
                    <select
                      id="drawer-edit-account-type"
                      value={editAccountType}
                      disabled={savingProfile}
                      onChange={(e) => {
                        const next = e.target.value as AccountType;
                        setEditAccountType(next);
                        if (next === "student") {
                          setEditDesignation("");
                          setEditStaffId("");
                        } else {
                          setEditProgramLevel("");
                          setEditYearOfStudy("");
                          setEditRollNumber("");
                        }
                      }}
                      className="h-9 px-2.5 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                    >
                      <option value="student">Student</option>
                      <option value="staff">Staff</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="drawer-edit-department"
                      className="font-label text-[11px] text-on-surface-secondary"
                    >
                      Department
                    </label>
                    <select
                      id="drawer-edit-department"
                      value={editDepartmentId}
                      disabled={savingProfile}
                      onChange={(e) => setEditDepartmentId(e.target.value)}
                      className="h-9 px-2.5 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                    >
                      <option value="">None / Unassigned</option>
                      {departments.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {editAccountType === "student" ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="drawer-edit-program"
                          className="font-label text-[11px] text-on-surface-secondary"
                        >
                          Program Level
                        </label>
                        <select
                          id="drawer-edit-program"
                          value={editProgramLevel}
                          disabled={savingProfile}
                          onChange={(e) => {
                            const next = e.target.value as ProgramLevel | "";
                            setEditProgramLevel(next);
                            if (next === "PG" && Number(editYearOfStudy) > 2) {
                              setEditYearOfStudy("2");
                            }
                          }}
                          className="h-9 px-2.5 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                        >
                          <option value="">—</option>
                          {PROGRAM_LEVELS.map((level) => (
                            <option key={level} value={level}>
                              {level}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor="drawer-edit-year"
                          className="font-label text-[11px] text-on-surface-secondary"
                        >
                          Year of Study
                        </label>
                        <select
                          id="drawer-edit-year"
                          value={editYearOfStudy}
                          disabled={savingProfile}
                          onChange={(e) => setEditYearOfStudy(e.target.value)}
                          className="h-9 px-2.5 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                        >
                          <option value="">—</option>
                          {yearOptions.map((opt) => (
                            <option key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="drawer-edit-roll-number"
                        className="font-label text-[11px] text-on-surface-secondary"
                      >
                        Roll Number
                      </label>
                      <input
                        id="drawer-edit-roll-number"
                        type="text"
                        maxLength={40}
                        value={editRollNumber}
                        onChange={(e) => setEditRollNumber(e.target.value)}
                        disabled={savingProfile}
                        className="h-9 px-3 rounded glass-input font-mono text-mono-sm text-on-surface uppercase disabled:opacity-60"
                      />
                    </div>
                  </>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="drawer-edit-designation"
                        className="font-label text-[11px] text-on-surface-secondary"
                      >
                        Designation
                      </label>
                      <select
                        id="drawer-edit-designation"
                        value={editDesignation}
                        disabled={savingProfile}
                        onChange={(e) =>
                          setEditDesignation(e.target.value as StaffDesignation | "")
                        }
                        className="h-9 px-2.5 rounded glass-input font-body text-body-sm text-on-surface disabled:opacity-60"
                      >
                        <option value="">—</option>
                        {STAFF_DESIGNATIONS.map((item) => (
                          <option key={item.value} value={item.value}>
                            {item.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="drawer-edit-staff-id"
                        className="font-label text-[11px] text-on-surface-secondary"
                      >
                        Staff ID
                      </label>
                      <input
                        id="drawer-edit-staff-id"
                        type="text"
                        maxLength={40}
                        value={editStaffId}
                        onChange={(e) => setEditStaffId(e.target.value)}
                        disabled={savingProfile}
                        className="h-9 px-3 rounded glass-input font-mono text-mono-sm text-on-surface uppercase disabled:opacity-60"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="drawer-edit-phone"
                    className="font-label text-[11px] text-on-surface-secondary"
                  >
                    Phone
                  </label>
                  <input
                    id="drawer-edit-phone"
                    type="tel"
                    maxLength={20}
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    disabled={savingProfile}
                    placeholder="Optional"
                    className="h-9 px-3 rounded glass-input font-mono text-mono-sm text-on-surface disabled:opacity-60"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1 border-t border-border-footer">
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={cancelEditingProfile}
                    className="px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-on-surface disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-3.5 py-1.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm transition-colors disabled:opacity-60"
                  >
                    {savingProfile ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="divide-y divide-border-footer rounded-md glass-subtle border border-border-subtle px-4 py-0.5 font-body text-body-sm">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Account Type</dt>
                  <dd className="font-medium text-on-surface text-right">
                    {designationLabel
                      ? `${accountTypeLabel} · ${designationLabel}`
                      : accountTypeLabel}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Department</dt>
                  <dd className="font-medium text-on-surface text-right">
                    {displayUser.departmentName || "—"}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Program / Year</dt>
                  <dd className="font-medium text-on-surface text-right">
                    {formatProgramAndYear(displayUser.programLevel, displayUser.yearOfStudy)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Roll Number</dt>
                  <dd className="font-mono text-mono-sm text-on-surface text-right">
                    {displayUser.rollNumber || "—"}
                  </dd>
                </div>
                {displayUser.staffId && (
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-on-surface-secondary shrink-0">Staff ID</dt>
                    <dd className="font-mono text-mono-sm text-on-surface text-right">
                      {displayUser.staffId}
                    </dd>
                  </div>
                )}
                {displayUser.phone && (
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-on-surface-secondary shrink-0">Phone</dt>
                    <dd className="font-mono text-mono-sm text-on-surface text-right">
                      {displayUser.phone}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </section>

          {/* Current Role(s) & Scope */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-label text-label-sm text-on-surface-secondary uppercase tracking-wide">
                Roles &amp; Scope
              </h3>
              <span className="font-body text-[12px] text-on-surface-muted tabular-nums">
                {displayUser.roleAssignments.length}{" "}
                {displayUser.roleAssignments.length === 1 ? "assignment" : "assignments"}
              </span>
            </div>

            {!displayUser.hasRole ? (
              <div className="p-3.5 rounded-md bg-status-warning-bg border border-status-warning/25 text-status-warning font-body text-body-sm">
                This user currently has no assigned RBAC role (<strong>No Role</strong>).
                Their account remains active and can be assigned a role anytime.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {displayUser.roleAssignments.map((assignment) => {
                  const modifiable = canModifyAssignment(assignment);
                  const scopeLabel = formatScopeLabel(assignment);
                  const isRevokingThis =
                    Boolean(assignment.id) && revokingAssignmentId === assignment.id;
                  return (
                    <div
                      key={assignment.id ?? `${assignment.role_id}-${scopeLabel}`}
                      className="p-3.5 rounded-md bg-surface/80 border border-border-subtle flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-on-surface text-body-sm">
                              {assignment.role_name || "Role"}
                            </span>
                            {assignment.role_rank !== null && (
                              <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                                (Rank {assignment.role_rank})
                              </span>
                            )}
                          </div>
                          {assignment.role_slug && (
                            <div className="font-mono text-[11px] text-on-surface-muted truncate mt-0.5">
                              {assignment.role_slug}
                            </div>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-sm bg-primary-container/70 border border-border-subtle text-primary font-label text-[11px] shrink-0">
                          {scopeLabel}
                        </span>
                      </div>

                      {canManageRolesFlag && (
                      <div className="flex items-center justify-end gap-2 pt-1 border-t border-border-footer">
                        {modifiable ? (
                          <button
                            type="button"
                            disabled={isRevokingThis || revokingAssignmentId !== null}
                            onClick={() => onRevokeAssignment(assignment)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input font-label text-[11px] text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50"
                          >
                            <UserMinus className="w-3 h-3" aria-hidden="true" />
                            <span>{isRevokingThis ? "Removing…" : "Remove"}</span>
                          </button>
                        ) : (
                          <span className="font-label text-[11px] text-on-surface-muted">
                            Restricted
                          </span>
                        )}
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Footer Actions */}
        {showFooterActions && (
          <div className="px-5 py-4 border-t border-border-subtle/80 bg-surface/65 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {effectiveCanAddUserRole && canManageRolesFlag && (
                <button
                  type="button"
                  onClick={() => onAddRole(displayUser)}
                  className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Role</span>
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  disabled={Boolean(deleteBlockedReason)}
                  title={
                    deleteBlockedReason ??
                    `Delete account ${displayUser.email}`
                  }
                  onClick={() => onDeleteAccount(displayUser)}
                  className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded glass-input font-label text-label-sm text-status-danger hover:border-status-danger/40 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Delete Account</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
