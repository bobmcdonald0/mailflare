export type ImapImportInput = {
	host: string;
	port: number;
	secure: boolean;
	username: string;
	password: string;
	folder: string;
	limit: number;
	/** Number of newest messages already imported by earlier batches. */
	offset: number;
	/** Longest wait for the server on one read; for tests. Defaults to 30 seconds. */
	readTimeoutMs?: number;
	/** Longest total time for one batch; for tests. Defaults to 5 minutes. */
	totalTimeoutMs?: number;
};
