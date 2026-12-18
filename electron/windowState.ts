import fs from 'node:fs';
import path from 'node:path';

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 820;
const MIN_WIDTH = 760;
const MIN_HEIGHT = 540;

export function getWindowStatePath(userDataDir: string): string {
  return path.join(userDataDir, 'window-state.json');
}

export function clampWindowBounds(
  saved: Partial<WindowBounds> | null | undefined,
  displays: DisplayWorkArea[]
): WindowBounds {
  const width =
    typeof saved?.width === 'number' && Number.isFinite(saved.width)
      ? Math.max(MIN_WIDTH, Math.round(saved.width))
      : DEFAULT_WIDTH;
  const height =
    typeof saved?.height === 'number' && Number.isFinite(saved.height)
      ? Math.max(MIN_HEIGHT, Math.round(saved.height))
      : DEFAULT_HEIGHT;
  const isMaximized = Boolean(saved?.isMaximized);

  if (
    typeof saved?.x !== 'number' ||
    typeof saved?.y !== 'number' ||
    !Number.isFinite(saved.x) ||
    !Number.isFinite(saved.y) ||
    displays.length === 0
  ) {
    return { width, height, isMaximized };
  }

  const visibleOnAny = displays.some((d) => {
    const overlapX = Math.min(saved.x! + width, d.x + d.width) - Math.max(saved.x!, d.x);
    const overlapY = Math.min(saved.y! + height, d.y + d.height) - Math.max(saved.y!, d.y);
    return overlapX >= 100 && overlapY >= 80;
  });

  if (!visibleOnAny) {
    const primary = displays[0];
    return {
      width: Math.min(width, primary.width),
      height: Math.min(height, primary.height),
      isMaximized: false,
    };
  }

  return {
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width,
    height,
    isMaximized,
  };
}

export function loadWindowState(userDataDir: string, displays: DisplayWorkArea[]): WindowBounds {
  try {
    const raw = fs.readFileSync(getWindowStatePath(userDataDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<WindowBounds>;
    return clampWindowBounds(parsed, displays);
  } catch {
    return clampWindowBounds(null, displays);
  }
}

export function saveWindowState(userDataDir: string, bounds: WindowBounds): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    const filePath = getWindowStatePath(userDataDir);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(bounds, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Best-effort persistence
  }
}
