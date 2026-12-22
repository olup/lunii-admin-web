import { stringify } from "yaml";
import { BLANK_MP3_FILE } from "..";
import {
  askFileFailure,
  resetPackInstallationState,
  state,
} from "../../store";
import { encryptFirstBlock, v2CommonKey } from "../cipher";
import {
  AudioEngineError,
  ConversionError,
  convertAudioToMP3,
} from "../converters/audio";
import { convertImageToBmp4 } from "../converters/image";
import { encryptAes } from "../crypto/aes";
import { encryptXxtea } from "../crypto/xxtea";
import {
  getFileHandleFromPath,
  getRootDirectory,
  readFileAsText,
  writeFile,
} from "../fs";
import {
  getAudioAssetList,
  getImageAssetList,
  getListNodesIndex,
  uuidToRef,
} from "../generators";
import { generateBinaryFromAssetIndex } from "../generators/asset";
import { v2GenerateBtBinary, v3GenerateBtBinary } from "../generators/bt";
import { generateLiBinary } from "../generators/li";
import { generateNiBinary } from "../generators/ni";
import {
  availableTemporarySpace,
  deviceSpaceMessage,
  directorySize,
  isMissingFile,
  isOutOfSpace,
  temporarySpace,
  temporarySpaceMessage,
} from "../storage";
import { unzip } from "../zip";
import { DeviceV2, DeviceV3 } from "./deviceInfo";
import { installPreparedPack } from "./transactions";
import { PackMetadata, StudioPack } from "./types";

export class PackFileError extends Error {
  readonly ffmpegLog: string[];
  constructor(
    readonly asset: string,
    cause: unknown,
  ) {
    super(
      cause instanceof Error
        ? cause.message
        : "Ce fichier n’a pas pu être préparé.",
      { cause },
    );
    this.ffmpegLog = cause instanceof ConversionError ? cause.ffmpegLog : [];
  }
}

const refreshTemporarySpace = async () =>
  state.installation.temporarySpace.set((await temporarySpace()) ?? null);

export const installPack = async (
  archive: FileSystemFileHandle,
  device: DeviceV2 | DeviceV3,
  deviceHandle: FileSystemDirectoryHandle,
) => {
  // identify the encryption method according to the device
  let encrypt: (block: Uint8Array) => Promise<Uint8Array | null>;

  if (device.version === "V2") {
    encrypt = encryptXxtea(v2CommonKey);
  } else if (device.version === "V3") {
    encrypt = encryptAes(device.easKey, device.iv);
  } else {
    throw new Error("Unknown device version");
  }

  state.installation.step.set("UNZIPPING");

  const file = await archive.getFile();
  const root = await getRootDirectory();

  // All callers hold the cross-tab device-write lock before entering this function.
  for await (const entry of root.values()) {
    if (
      entry.kind === "directory" &&
      (entry.name === "temp" || entry.name.startsWith("lunii-install-"))
    ) {
      await root.removeEntry(entry.name, { recursive: true });
    }
  }
  // The extracted ZIP alone takes about as much space as the ZIP itself.
  const available = await availableTemporarySpace();
  if (available !== undefined && available < file.size) {
    throw new Error(temporarySpaceMessage(available, file.size));
  }
  const tempName = `lunii-install-${crypto.randomUUID()}`;
  let copying = false;
  try {
    const tempDir = await root.getDirectoryHandle(tempName, { create: true });
    // Each attempt owns its staging directory, including after a tab crash.
    const zipDir = await tempDir.getDirectoryHandle("zip", { create: true });
    const outDir = await tempDir.getDirectoryHandle("output", {
      create: true,
    });

    // unzip the archive
    await unzip(file, zipDir);
    await refreshTemporarySpace();

    const replacedBySilence: string[] = [];
    const convertPackFile = async (
      name: string,
      convert: (file: File) => Promise<Uint8Array>,
      placeholder?: Uint8Array,
    ) => {
      const path = "assets/" + name;
      for (;;) {
        let failure: PackFileError | AudioEngineError;
        try {
          const handle = await getFileHandleFromPath(zipDir, path);
          return await convert(await handle.getFile());
        } catch (error) {
          failure =
            error instanceof AudioEngineError
              ? error
              : new PackFileError(
                  path,
                  isMissingFile(error)
                    ? new Error("Ce fichier est absent du ZIP.", {
                        cause: error,
                      })
                    : error,
                );
          if (isOutOfSpace(error)) throw failure;
        }
        await refreshTemporarySpace();
        // A missing engine says nothing about the file, so it must not be blamed or silenced.
        const fileFailure = failure instanceof PackFileError ? failure : null;
        const choice = await askFileFailure({
          asset: fileFailure?.asset,
          message: failure.message,
          ffmpegLog: fileFailure?.ffmpegLog ?? [],
          canSkip: !!fileFailure && placeholder !== undefined,
        });
        if (choice === "retry") continue;
        if (choice === "skip" && placeholder) {
          replacedBySilence.push(path);
          return placeholder;
        }
        throw failure;
      }
    };

    // read the pack.json
    const packJson = await readFileAsText(
      await zipDir.getFileHandle("story.json"),
    );
    const pack: StudioPack = JSON.parse(packJson);

    if (
      (pack.title != null && typeof pack.title !== "string") ||
      (pack.description != null && typeof pack.description !== "string")
    ) {
      throw new Error(
        "Le titre et la description du pack doivent être du texte.",
      );
    }
    const packUuid = pack.uuid || pack.stageNodes?.[0]?.uuid;
    if (
      !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(packUuid) ||
      !Array.isArray(pack.stageNodes) ||
      !pack.stageNodes.length ||
      !Array.isArray(pack.actionNodes)
    ) {
      throw new Error("Ce fichier ne contient pas un pack STUdio valide.");
    }
    const metadata: PackMetadata = {
      description: pack.description || "",
      ref: uuidToRef(packUuid),
      title: pack.title || "",
      uuid: packUuid,
      packType: "custom",
      installSource: "lunii-admin",
    };

    state.installation.pack.set(metadata);
    state.installation.step.set("PREPARING");

    // prepare datas
    const imageAssetList = getImageAssetList(pack);
    const audioAssetList = getAudioAssetList(pack);
    const listNodesList = getListNodesIndex(pack.actionNodes);

    // generate binaries
    const riBinary = generateBinaryFromAssetIndex(imageAssetList);
    const siBinary = generateBinaryFromAssetIndex(audioAssetList);

    const niBinary = generateNiBinary(
      pack,
      imageAssetList,
      audioAssetList,
      listNodesList,
    );

    const liBinary = generateLiBinary(listNodesList, pack.stageNodes);

    const btBinary =
      device.version == "V3"
        ? await v3GenerateBtBinary()
        : await v2GenerateBtBinary(
            await encryptFirstBlock(riBinary, encrypt),
            (device as DeviceV2).specificKey,
          );

    if (!btBinary) throw new Error("Failed to generate bt binary");

    // write binaries
    await writeFile(outDir, "ni", niBinary, true);
    console.log("about to write li, ri, si");
    await writeFile(
      outDir,
      "li",
      await encryptFirstBlock(liBinary, encrypt),
      true,
    );
    await writeFile(
      outDir,
      "ri",
      await encryptFirstBlock(riBinary, encrypt),
      true,
    );
    await writeFile(
      outDir,
      "si",
      await encryptFirstBlock(siBinary, encrypt),
      true,
    );
    await writeFile(outDir, "bt", btBinary, true);

    console.log("All binaries were successfully generated");

    state.installation.step.set("IMAGES");

    // convert and write all images to bmp4
    for (const asset of imageAssetList) {
      const bmp = await convertPackFile(asset.name, async (imageFile) => {
        const bmpBlob = await convertImageToBmp4(imageFile);
        return new Uint8Array(await bmpBlob.arrayBuffer());
      });

      const cipheredBmp = await encryptFirstBlock(bmp, encrypt);

      const assetName = asset.position.toString().padStart(8, "0");
      await writeFile(outDir, "rf/000/" + assetName, cipheredBmp, true);
      // await writeFile(outDir, "rf/000/" + assetName + "-debug.bmp", bmp, true); // debug
      await refreshTemporarySpace();
    }
    console.log("All images were successfully converted to bmp4");

    state.installation.audioFileGenerationProgress.totalCount.set(
      audioAssetList.length,
    );

    state.installation.step.set("CONVERTING");
    // convert and write all audios to mp3
    for (const asset of audioAssetList) {
      const assetName = asset.position.toString().padStart(8, "0");

      // insert blank mp3 when we find an empty audio
      if (asset.name === "BLANK_MP3") {
        const cipheredMp3 = await encryptFirstBlock(BLANK_MP3_FILE, encrypt);
        await writeFile(outDir, "sf/000/" + assetName, cipheredMp3, true);
        state.installation.audioFileGenerationProgress.doneCount.set(
          asset.position + 1,
        );
        continue;
      }

      // otherwise convert the file
      const mp3 = await convertPackFile(
        asset.name,
        convertAudioToMP3,
        BLANK_MP3_FILE,
      );
      const cipheredMp3 = await encryptFirstBlock(mp3, encrypt);

      await writeFile(outDir, "sf/000/" + assetName, cipheredMp3, true);
      // await writeFile(outDir, "sf/000/" + assetName + "-debug.mp3", mp3, true); //debug
      console.log(
        `Audio file ${asset.position} / ${audioAssetList.length} converted to mp3`,
      );
      state.installation.audioFileGenerationProgress.doneCount.set(
        asset.position + 1,
      );
      await refreshTemporarySpace();
    }
    console.log("All audios were successfully converted to mp3");

    // write yaml metadata
    await writeFile(outDir, "md", stringify(metadata), true);

    console.log("Metadata was successfully generated");

    state.installation.step.set("COPYING");
    copying = true;
    try {
      await installPreparedPack(deviceHandle, metadata.uuid, outDir);
    } catch (error) {
      if (!isOutOfSpace(error)) throw error;
      const packSize = await directorySize(outDir).catch(() => undefined);
      throw new Error(deviceSpaceMessage(packSize), { cause: error });
    }

    const hasTitle = typeof pack.title === "string" && pack.title.trim() !== "";
    return { hasTitle, archiveSize: file.size, replacedBySilence };
  } catch (error) {
    if (copying || !isOutOfSpace(error)) throw error;
    throw new Error(
      temporarySpaceMessage(await availableTemporarySpace(), file.size),
      { cause: error },
    );
  } finally {
    // clean
    await root.removeEntry(tempName, { recursive: true }).catch(() => {});
    console.log("Temporary files were successfully removed");
    resetPackInstallationState();
  }
};
