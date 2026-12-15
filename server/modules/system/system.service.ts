type SystemUpdateCommandResult = {
  exitCode: number | null;
  output: string;
  errorOutput: string;
};

type SystemUpdateDependencies = {
  appRoot: string;
  homeDirectory: string;
  installMode: 'git' | 'npm';
  isPlatform: boolean;
  environment: NodeJS.ProcessEnv;
  runShellCommand(
    command: string,
    workingDirectory: string,
    environment: NodeJS.ProcessEnv,
    onOutput: (output: string) => void,
    onErrorOutput: (errorOutput: string) => void,
  ): Promise<SystemUpdateCommandResult>;
  logInfo(message: string, detail?: string): void;
  logError(message: string, detail?: string): void;
};

export const MANUAL_UPDATE_MESSAGE = 'Per aggiornare CodeCLI: git pull, poi npm ci && npm run build nella cartella del progetto';

/** On the branch checked out (never a switch to main), fast-forward only, then reinstall and rebuild. */
export const GIT_UPDATE_COMMAND = 'git pull --ff-only && npm ci && npm run build';

/**
 * Creates the update workflow used by the system module and its focused tests.
 * Runtime-specific process spawning stays behind the injected command adapter.
 */
export function createSystemUpdateService(dependencies: SystemUpdateDependencies) {
  return {
    /** Selects and executes the correct update workflow for this installation. */
    async updateSystem() {
      // CodeCLI is not on npm (the npm package is CloudCLI's): a copy without git
      // is never updated by installing it.
      if (!dependencies.isPlatform && dependencies.installMode !== 'git') {
        return { success: false as const, error: MANUAL_UPDATE_MESSAGE };
      }
      const updateCommand = dependencies.isPlatform
        ? 'npm run update:platform'
        : GIT_UPDATE_COMMAND;
      const workingDirectory = dependencies.appRoot;

      dependencies.logInfo('Starting system update from directory:', workingDirectory);

      try {
        const result = await dependencies.runShellCommand(
          updateCommand,
          workingDirectory,
          dependencies.environment,
          (output) => dependencies.logInfo('Update output:', output),
          (errorOutput) => dependencies.logError('Update error:', errorOutput),
        );

        if (result.exitCode === 0) {
          return {
            success: true as const,
            output: result.output || 'Update completed successfully',
            message: 'Update completed. Please restart the server to apply changes.',
          };
        }

        return {
          success: false as const,
          error: [
            `Aggiornamento non riuscito (${updateCommand}, uscito con codice ${result.exitCode}): vedi i dettagli.`,
            ...(dependencies.isPlatform ? [] : [MANUAL_UPDATE_MESSAGE]),
          ].join(' '),
          output: result.output,
          errorOutput: result.errorOutput,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        dependencies.logError('Update process error:', message);
        return {
          success: false as const,
          error: message,
        };
      }
    },
  };
}
