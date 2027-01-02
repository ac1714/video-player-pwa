/**
 * Pure queue ordering helpers.
 *
 * Invariant:
 * - The currently playing video (when present in the queue) is always shown at index 0 (top).
 * - Once a video finishes playing or is skipped, it drops to the bottom (end) of the queue.
 * - Going to the previous track restores the track from the bottom of the queue back to index 0.
 */

/**
 * Ensures `activeTrackId`, if present in `queue`, is placed at index 0.
 */
export function pinActiveTrackToTop(queue: string[], activeTrackId: string | null): string[] {
  if (!activeTrackId || queue.length <= 1) return queue;
  const idx = queue.indexOf(activeTrackId);
  if (idx <= 0) return queue;
  return [activeTrackId, ...queue.slice(0, idx), ...queue.slice(idx + 1)];
}

/**
 * Advances the queue when `finishedOrSkippedId` finishes playing or is skipped (Next).
 * Drops the finished/skipped track to the bottom and puts the next track at index 0.
 */
export function advanceQueueAfterTrack(
  queue: string[],
  finishedOrSkippedId: string | null
): { nextQueue: string[]; nextTrackId: string | null } {
  if (queue.length === 0) {
    return { nextQueue: queue, nextTrackId: null };
  }

  const curIdx = finishedOrSkippedId ? queue.indexOf(finishedOrSkippedId) : -1;
  if (curIdx >= 0) {
    if (queue.length === 1) {
      return { nextQueue: queue, nextTrackId: null };
    }
    const nextIdx = (curIdx + 1) % queue.length;
    const nextTrackId = queue[nextIdx];
    const nextQueue = [
      ...queue.slice(curIdx + 1),
      ...queue.slice(0, curIdx),
      queue[curIdx],
    ];
    return { nextQueue, nextTrackId };
  }

  // Current track is not in the queue; start from the top of the queue.
  return { nextQueue: queue, nextTrackId: queue[0] };
}

/**
 * Moves a finished track to the bottom of the queue (used when a track ends with auto-play off).
 */
export function dropPlayedTrackToBottom(queue: string[], playedId: string | null): string[] {
  if (!playedId || queue.length <= 1) return queue;
  const idx = queue.indexOf(playedId);
  if (idx === -1 || idx === queue.length - 1) return queue;
  return [...queue.slice(0, idx), ...queue.slice(idx + 1), playedId];
}

/**
 * Moves to the previous track in the queue (inverse of `advanceQueueAfterTrack`).
 * Brings the track from the bottom of the queue back to index 0 without dropping the current track to the bottom.
 */
export function rewindQueueToPrevTrack(
  queue: string[],
  currentId: string | null
): { nextQueue: string[]; prevTrackId: string | null } {
  if (queue.length === 0) {
    return { nextQueue: queue, prevTrackId: null };
  }

  const curIdx = currentId ? queue.indexOf(currentId) : -1;
  if (curIdx >= 0) {
    if (queue.length === 1) {
      return { nextQueue: queue, prevTrackId: null };
    }
    const prevIdx = (curIdx - 1 + queue.length) % queue.length;
    const prevTrackId = queue[prevIdx];
    const nextQueue = [...queue.slice(prevIdx), ...queue.slice(0, prevIdx)];
    return { nextQueue, prevTrackId };
  }

  const prevTrackId = queue[queue.length - 1];
  const nextQueue = [prevTrackId, ...queue.slice(0, -1)];
  return { nextQueue, prevTrackId };
}

/**
 * Activates a manually chosen track (`targetTrackId`) at the top of the queue.
 * If another track (`previousActiveId`) was currently playing in the queue, it was skipped and drops to the bottom.
 */
export function activateTrackInQueue(
  queue: string[],
  targetTrackId: string,
  previousActiveId: string | null,
  addIfMissing: boolean = false
): string[] {
  if (!targetTrackId) return queue;

  const wasInQueue = queue.includes(targetTrackId);

  if (previousActiveId === targetTrackId) {
    if (wasInQueue) {
      return pinActiveTrackToTop(queue, targetTrackId);
    }
    return addIfMissing ? [targetTrackId, ...queue] : queue;
  }

  const rest = queue.filter((id) => id !== targetTrackId);

  let orderedRest = rest;
  if (previousActiveId && rest.includes(previousActiveId)) {
    orderedRest = [...rest.filter((id) => id !== previousActiveId), previousActiveId];
  }

  if (wasInQueue || addIfMissing) {
    return [targetTrackId, ...orderedRest];
  }

  return orderedRest;
}

/**
 * Rotates a playlist's track IDs so `startTrackId` (if provided) is at index 0,
 * preserving the playlist's circular order.
 */
export function rotatePlaylistQueueToStart(fileIds: string[], startTrackId?: string): string[] {
  if (!startTrackId || fileIds.length <= 1) return [...fileIds];
  const idx = fileIds.indexOf(startTrackId);
  if (idx <= 0) return [...fileIds];
  return [...fileIds.slice(idx), ...fileIds.slice(0, idx)];
}

/**
 * Returns the first queue index that can be reordered by the user.
 * When index 0 is the currently playing track, index 0 is pinned and "Up Next" starts at index 1.
 */
export function getFirstMovableIndex(queue: string[], activeTrackId: string | null): number {
  return activeTrackId && queue.length > 0 && queue[0] === activeTrackId ? 1 : 0;
}
