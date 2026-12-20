/**
 * Stand-in for the `vscode` module, which only exists inside VS Code. Tests route the `vscode` import of the code
 * under test here with a `registerHooks` resolve hook, see `timeline-schemes.test.ts`.
 */
export class Disposable {
  dispose(): void {}
}

const disposable: Disposable = new Disposable();

export interface TimelineProviderRegistration {
  id: string;
  label: string;
  schemes: readonly string[];
}

/** Every `workspace.registerTimelineProvider` call, in order. */
export const timelineProviderRegistrations: TimelineProviderRegistration[] = [];

export class EventEmitter<T> {
  event(): Disposable {
    return disposable;
  }
  fire(_value?: T): void {}
  dispose(): void {}
}

export class TimelineItem {
  constructor(
    readonly label: string,
    readonly timestamp: number,
  ) {}
}

export class TreeItem {}

export const workspace = {
  registerTimelineProvider(id: string, label: string, schemes: readonly string[]): Disposable {
    timelineProviderRegistrations.push({ id, label, schemes });
    return disposable;
  },
  registerWorkspaceTimelineProvider(): Disposable {
    return disposable;
  },
  onDidChangeConfiguration(): Disposable {
    return disposable;
  },
};

export const window = {
  onDidChangeActiveTextEditor(): Disposable {
    return disposable;
  },
  tabGroups: {
    onDidChangeTabs(): Disposable {
      return disposable;
    },
    onDidChangeTabGroups(): Disposable {
      return disposable;
    },
  },
};

export const commands = {
  registerCommand(): Disposable {
    return disposable;
  },
};
