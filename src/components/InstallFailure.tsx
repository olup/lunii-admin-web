import { Alert, Button, Code, Group, Text } from "@mantine/core";
import {
  IconAlertTriangle,
  IconRefresh,
  IconVolumeOff,
} from "@tabler/icons-react";
import { answerFileFailure, type FileFailure } from "../store";

export const FilePath = ({ path }: { path: string }) => (
  <Code style={{ wordBreak: "break-all" }}>{path}</Code>
);

export const FfmpegDetails = ({ lines }: { lines?: string[] }) =>
  !!lines?.length && (
    <details style={{ marginTop: 8 }}>
      <summary style={{ cursor: "pointer", fontSize: 14 }}>
        Dernières lignes de FFmpeg
      </summary>
      <Code block mt={6} style={{ whiteSpace: "pre-wrap" }}>
        {lines.join("\n")}
      </Code>
    </details>
  );

export const FailurePanel = ({ failure }: { failure: FileFailure }) => (
  <Alert
    color="orange"
    icon={<IconAlertTriangle size={18} />}
    title={
      failure.asset
        ? "Un fichier bloque l’installation"
        : "L’installation est en pause"
    }
  >
    <Text size="sm">{failure.message}</Text>
    {failure.asset && (
      <Text size="sm" mt={6}>
        Fichier en cause : <FilePath path={failure.asset} />
      </Text>
    )}
    <FfmpegDetails lines={failure.ffmpegLog} />
    <Group mt="sm" gap="xs">
      <Button
        size="xs"
        leftSection={<IconRefresh size={14} />}
        onClick={() => answerFileFailure("retry")}
      >
        {failure.asset ? "Réessayer ce fichier" : "Réessayer"}
      </Button>
      {failure.canSkip && (
        <Button
          size="xs"
          variant="light"
          leftSection={<IconVolumeOff size={14} />}
          onClick={() => answerFileFailure("skip")}
        >
          Remplacer par un silence
        </Button>
      )}
      <Button
        size="xs"
        variant="subtle"
        color="red"
        onClick={() => answerFileFailure("cancel")}
      >
        Annuler ce pack
      </Button>
    </Group>
  </Alert>
);
