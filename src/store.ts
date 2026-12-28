import { observable } from "@legendapp/state";
import { PackMetadata } from "./utils/lunii/types";
import { DeviceV2, DeviceV3 } from "./utils/lunii/deviceInfo";
import type { TemporarySpace } from "./utils/storage";

export type FileFailure = {
  asset?: string;
  message: string;
  ffmpegLog: string[];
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
      failedAsset?: string;
      ffmpegLog?: string[];
      replacedBySilence?: string[];
    }[],
    isInstalling: false,
    retry: null as {
      handle: FileSystemDirectoryHandle;
      files: FileSystemFileHandle[];
    } | null,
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
    retry: null,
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
