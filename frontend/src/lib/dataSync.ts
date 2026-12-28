import { useEffect, useRef } from "react";

import { invalidateMemoryCache } from "@/lib/memoryCache";

export type DataSyncTopic =
  | "users"
  | "roles"
  | "communities"
  | "auth"
  | "events"
  | "registrations"
  | "notifications";

export type DataSyncAction =
  | "create"
  | "update"
  | "delete"
  | "assign"
  | "revoke"
  | "bulk"
  | "refresh";

export interface UserSyncPatch {
  fullName?: string;
  email?: string;
  phone?: string;
  avatarUrl?: string | null;
  accountType?: string;
  designation?: string | null;
  staffId?: string | null;
  programLevel?: string | null;
  departmentId?: string | null;
  departmentName?: string;
  yearOfStudy?: number | null;
  rollNumber?: string | null;
  academicLabel?: string;
  baseRole?: string;
}

export interface DataSyncPayload {
  topic: DataSyncTopic;
  timestamp: number;
  source?: string;
  action?: DataSyncAction;
  userId?: string;
  userIds?: string[];
  roleId?: string;
  assignmentId?: string;
  communityId?: string;
  communityName?: string;
  eventId?: string;
  registrationId?: string;
  departmentId?: string | null;
  departmentName?: string;
  userPatch?: UserSyncPatch;
  deleted?: boolean;
  fromBroadcast?: boolean;
}

export type DataSyncEventInput = Omit<
  DataSyncPayload,
  "topic" | "timestamp" | "fromBroadcast"
>;

type DataSyncListener = (event: DataSyncPayload) => void;

const BROADCAST_CHANNEL_NAME = "passiffy:data-sync";

const listeners = new Map<DataSyncTopic, Set<DataSyncListener>>();
const lastTopicTimestamps = new Map<DataSyncTopic, number>();

let broadcastChannel: BroadcastChannel | null = null;
let broadcastInitAttempted = false;

function invalidateCachesForTopic(topic: DataSyncTopic): void {
  switch (topic) {
    case "communities":
      invalidateMemoryCache("/communities");
      invalidateMemoryCache("/events");
      break;
    case "events":
      invalidateMemoryCache("/events");
      break;
    case "registrations":
      invalidateMemoryCache("/registrations/me");
      invalidateMemoryCache("/events");
      break;
    case "users":
    case "auth":
      invalidateMemoryCache("/registrations/me");
      invalidateMemoryCache("/certificates/me");
      break;
    case "roles":
      invalidateMemoryCache("/events/managed");
      invalidateMemoryCache("/events/eligible-communities");
      break;
    case "notifications":
      invalidateMemoryCache("/notifications");
      break;
  }
}

function dispatchLocal(event: DataSyncPayload): void {
  const topicListeners = listeners.get(event.topic);
  if (!topicListeners || topicListeners.size === 0) return;

  for (const listener of Array.from(topicListeners)) {
    try {
      listener(event);
    } catch {
      // Isolate listener errors so all subscribers receive updates.
    }
  }
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return null;
  }
  if (broadcastInitAttempted) {
    return broadcastChannel;
  }
  broadcastInitAttempted = true;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.addEventListener("message", (msg: MessageEvent<unknown>) => {
      const data = msg.data;
      if (!data || typeof data !== "object") return;
      const candidate = data as Partial<DataSyncPayload>;
      if (!candidate.topic || typeof candidate.timestamp !== "number") return;
      invalidateCachesForTopic(candidate.topic);
      lastTopicTimestamps.set(
        candidate.topic,
        Math.max(lastTopicTimestamps.get(candidate.topic) ?? 0, candidate.timestamp)
      );
      dispatchLocal({
        ...(candidate as DataSyncPayload),
        fromBroadcast: true,
      });
    });
    broadcastChannel = channel;
  } catch {
    broadcastChannel = null;
  }
  return broadcastChannel;
}

function normalizeTopics(
  topics: DataSyncTopic | readonly DataSyncTopic[]
): DataSyncTopic[] {
  const arr = Array.isArray(topics) ? topics : [topics];
  return Array.from(new Set(arr));
}

export function emitDataSync(
  topics: DataSyncTopic | readonly DataSyncTopic[],
  detail: DataSyncEventInput = {}
): void {
  const topicList = normalizeTopics(topics);
  const channel = getBroadcastChannel();
  const now = Date.now();

  for (const topic of topicList) {
    invalidateCachesForTopic(topic);
    lastTopicTimestamps.set(topic, now);
    const payload: DataSyncPayload = {
      ...detail,
      topic,
      timestamp: now,
    };
    dispatchLocal(payload);
    if (channel) {
      try {
        channel.postMessage(payload);
      } catch {
        // Ignore postMessage failures (e.g. non-cloneable payload or closed channel).
      }
    }
  }
}

export function subscribeDataSync(
  topics: DataSyncTopic | readonly DataSyncTopic[],
  listener: DataSyncListener
): () => void {
  getBroadcastChannel();
  const topicList = normalizeTopics(topics);
  for (const topic of topicList) {
    let set = listeners.get(topic);
    if (!set) {
      set = new Set();
      listeners.set(topic, set);
    }
    set.add(listener);
  }

  return () => {
    for (const topic of topicList) {
      const set = listeners.get(topic);
      if (!set) continue;
      set.delete(listener);
      if (set.size === 0) {
        listeners.delete(topic);
      }
    }
  };
}

export function getLastSyncTimestamp(topic: DataSyncTopic): number {
  return lastTopicTimestamps.get(topic) ?? 0;
}

export function useDataSync(
  topics: DataSyncTopic | readonly DataSyncTopic[],
  handler: DataSyncListener,
  options?: { enabled?: boolean }
): void {
  const enabled = options?.enabled ?? true;
  const handlerRef = useRef<DataSyncListener>(handler);
  handlerRef.current = handler;

  const topicsKey = normalizeTopics(topics).sort().join("|");

  useEffect(() => {
    if (!enabled || !topicsKey) return;
    const topicList = topicsKey.split("|") as DataSyncTopic[];
    return subscribeDataSync(topicList, (event) => {
      handlerRef.current(event);
    });
  }, [enabled, topicsKey]);
}
