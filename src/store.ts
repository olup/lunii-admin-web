import { observable } from "@legendapp/state";
import { PackMetadata } from "./utils/lunii/types";
import { DeviceV2, DeviceV3 } from "./utils/lunii/deviceInfo";
import type { TemporarySpace } from "./utils/storage";

// A file of the pack that could not be converted, waiting for the user's choice.
export type FileFailure = {
  file: string;
  message: string;
  details: string[];
  canSkip: boolean;
};
export type FileFailureChoice = "retry" | "skip" | "cancel";

export const state = observable({
  luniiHandle: null as FileSystemDirectoryHandle | null,
  device: null as DeviceV2 | DeviceV3 | null,
  keyPackReference: null as {
    uuid: string;
    key: string;
    iv: string;
  } | null,

  isWriting: false,
  connectionId: "",

  installation: {
    results: [] as {
      name: string;
      status: "success" | "error";
      message: string;
      // Asset path inside the ZIP that caused the error, when known.
      file?: string;
      // Last lines printed by FFmpeg when a conversion failed.
      details?: string[];
      // Audio files replaced by silence at the user's request.
      skipped?: string[];
    }[],
    isInstalling: false,
    // Whether the ZIP that failed can be installed again.
    canRetry: false,
    fileFailure: null as FileFailure | null,
    temporarySpace: null as TemporarySpace | null,
    packInstallationProgress: {
      totalCount: 0,
      doneCount: 0,
    },
    pack: null as PackMetadata | null,
    audioFileGenerationProgress: {
      conversionProgress: 0,
      totalCount: 0,
      doneCount: 0,
    },
    step: "" as
      | ""
      | "UNZIPPING"
      | "PREPARING"
      | "CONVERTING"
      | "COPYING"
      | "IMAGES"
      | "AUDIO_ENGINE",
  },
});

// reset installation values for the pack
export const resetPackInstallationState = () => {
  state.installation.assign({
    pack: null,
    fileFailure: null,
    audioFileGenerationProgress: {
      conversionProgress: 0,
      totalCount: 0,
      doneCount: 0,
    },
    step: "",
  });
};

// reset installation values for the complete process (multiple packs)
export const resetInstallationState = () => {
  state.installation.set({
    results: [],
    canRetry: false,
    fileFailure: null,
    temporarySpace: null,
    packInstallationProgress: {
      totalCount: 0,
      doneCount: 0,
    },
    isInstalling: false,
    pack: null,
    audioFileGenerationProgress: {
      conversionProgress: 0,
      totalCount: 0,
      doneCount: 0,
    },
    step: "",
  });
};

let answerPending: ((choice: FileFailureChoice) => void) | null = null;

// Pauses the install until the user picks what to do with the failed file.
export function askFileFailure(failure: FileFailure) {
  answerPending?.("cancel");
  state.installation.fileFailure.set(failure);
  return new Promise<FileFailureChoice>((resolve) => {
    answerPending = resolve;
  });
}

export function answerFileFailure(choice: FileFailureChoice) {
  const resolve = answerPending;
  answerPending = null;
  state.installation.fileFailure.set(null);
  resolve?.(choice);
}
