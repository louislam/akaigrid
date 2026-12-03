import * as log from "@std/log";
import process from "node:process";
import { z } from "zod";
import * as path from "@std/path";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { VideoInfo } from "../common/util.ts";
import { fileURLToPath } from "node:url";
import * as jsonc from "@std/jsonc";
import * as semver from "@std/semver";

/**
 * After compiled, some files are inside the executable, so the path is different
 */
export function getSourceDir(): string {
    if (Deno.build.standalone) {
        // `..` go up one leve is the root. In case this file moved to another folder in the future, be careful
        return path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
    } else {
        return "./";
    }
}

const ffprobe = "./tools/ffmpeg/bin/ffprobe.exe";
const ffmpeg = "./tools/ffmpeg/bin/ffmpeg.exe";

const denoJSONCPath = path.join(getSourceDir(), "./deno.jsonc");
export const denoJSONC = jsonc.parse(await Deno.readTextFile(denoJSONCPath));
let version = "unknown";
if (denoJSONC && typeof denoJSONC === "object" && !Array.isArray(denoJSONC) && typeof denoJSONC.version === "string") {
    version = denoJSONC.version;
}

// Parse deno.jsonc
export const appVersion = version;

// better for auto import for IDE
export { log };

export const placeholderImagePath = path.join(getFrontendDir(), "1x1.png");

// Define the schema matching AkaiGridConfig
export const AkaiGridConfigSchema = z.object({
    host: z.string().default("127.0.0.1"),
    port: z.number().default(60001),
    folders: z.array(z.string()).default([]),
    hideDotfiles: z.boolean().default(true),
    launchBrowser: z.boolean().default(true),
    bringFolderToTop: z.boolean().default(false),
    bringFolderToTopDone: z.boolean().default(false),
    updateDateAccessed: z.boolean().default(false),
    player: z.string().default(""),
    aniListID: z.string().optional(),
});

// Infer the type from the schema (matches AkaiGridConfig)
export type AkaiGridConfig = z.infer<typeof AkaiGridConfigSchema>;

// Schema matching the raw AniList GraphQL Media object shape
const RawAnimeMediaSchema = z.object({
    title: z.object({
        userPreferred: z.string().nullish(),
        romaji: z.string().nullish(),
        english: z.string().nullish(),
        native: z.string().nullish(),
    }).nullish(),
    coverImage: z.object({
        large: z.string().nullish(),
    }).nullish(),
    episodes: z.number().nullish(),
    mediaListEntry: z.object({
        status: z.string().nullish(),
        progress: z.number().nullish(),
    }).nullish(),
});

export const AnimeInfoSchema = RawAnimeMediaSchema.transform((m) => ({
    title: m.title?.userPreferred ?? m.title?.romaji ?? m.title?.english ?? m.title?.native ?? "Unknown",
    thumbnail: m.coverImage?.large ?? "",
    episodes: m.episodes ?? null,
    userStatus: m.mediaListEntry?.status ?? null,
    userProgress: m.mediaListEntry?.progress ?? null,
}));
export type AnimeInfo = z.infer<typeof AnimeInfoSchema>;

/**
 * For cmd.exe's start command, escape the string
 * @param str
 */
export function escapeString(str: string) {
    return `"${str.replace(/"/g, '""')}"`;
}

export function setupLog() {
    const useColors = isDev();
    let logLevel: log.LevelName = "INFO";

    if (process.env.LOG_LEVEL) {
        for (const level in log.LogLevels) {
            if (level === process.env.LOG_LEVEL) {
                logLevel = level as log.LevelName;
                break;
            }
        }
        throw new Error(`Invalid log level: ${process.env.LOG_LEVEL}`);
    } else if (isDev()) {
        logLevel = "DEBUG";
    }

    log.setup({
        handlers: {
            console: new log.ConsoleHandler("DEBUG", {
                formatter: (record) => `[${record.levelName}] ${record.msg}`,
                useColors,
            }),
        },
        loggers: {
            default: {
                level: logLevel,
                handlers: ["console"],
            },
        },
    });

    return logLevel;
}

export function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getFrontendDir(): string {
    return path.join(getSourceDir(), "./frontend-dist");
}

/**
 * Launch a file or folder
 *
 * Previously used `start "path"`, but sometimes, it won't launch at the first click.
 * And then changed to use "open" package, but the video player doesn't launch in foreground.
 *
 * @param target File path
 */
export function start(target: string) {
    try {
        return new Deno.Command(getFocusLaunchPath(), {
            args: [target],
            stdout: "null",
            stderr: "null",
        }).spawn();
    } catch (_e) {
        // focus_launch.exe is not available, fall back to the old behavior.
        return new Deno.Command("explorer.exe", {
            args: [target],
            stdout: "null",
            stderr: "null",
        }).spawn();
    }
}

function getFocusLaunchPath(): string {
    let dir = "./";
    if (Deno.build.standalone) {
        dir = path.dirname(Deno.execPath());
    }
    return path.join(dir, "./focus_launch.exe");
}

export function isDev() {
    return process.env.NODE_ENV === "development";
}

export function isDemo() {
    return process.env.NODE_ENV === "demo";
}

export function allowDevAllOrigin(res: Response) {
    if (isDev()) {
        res.headers.set("Access-Control-Allow-Origin", "*");
        res.headers.set("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS");
        res.headers.set("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
    }
}

/**
 * Reference: https://stackoverflow.com/a/45242825/1097815
 */
export function isSubPath(parent: string, child: string): boolean {
    const relative = path.relative(parent, child);
    log.debug("Parent: " + parent);
    log.debug("Checking child: " + child);
    log.debug("Relative: " + relative);

    if (!relative) {
        return false;
    }
    return !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function isSamePath(path1: string, path2: string): boolean {
    return path.normalize(path1) === path.normalize(path2);
}

/**
 * Re-implementation of MPC-HC's getRFEHash
 * https://github.com/clsid2/mpc-hc/blob/182153b6b49336a172e18f6956d848a6a7c47508/src/mpc-hc/AppSettings.cpp#L2875
 */
export function getRFEHash(path: string) {
    const loweredPath = path.toLowerCase();
    // Well, I probably cannot solve this without Grok 3's help.
    const data = Buffer.from(loweredPath, "utf16le");
    return getShortHash(data);
}

/**
 * Re-implementation of MPC-HC's getShortHash
 * https://github.com/clsid2/mpc-hc/blob/182153b6b49336a172e18f6956d848a6a7c47508/src/mpc-hc/AppSettings.cpp#L2875
 */
export function getShortHash(bytes: Uint8Array): string {
    const shortHashLen = 12;
    try {
        // Create SHA-1 hash
        const hash = createHash("sha1");
        hash.update(bytes);
        const hashBuffer = hash.digest();

        // Convert to Base64
        const longHash = hashBuffer.toString("base64");

        // Return first 12 characters
        return longHash.slice(0, shortHashLen);
    } catch (error) {
        console.error("Hashing failed:", error);
        return "";
    }
}

export async function getVideoInfo(videoPath: string): Promise<VideoInfo> {
    const output = await Deno.spawnAndWait(ffprobe, [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        videoPath,
    ]);
    if (output.code !== 0) {
        const errorMsg = new TextDecoder().decode(output.stderr);
        throw new Error(`Error executing ffprobe: ${errorMsg}, ${output.code}`);
    }
    const decoder = new TextDecoder();
    const json = decoder.decode(output.stdout);
    const data = JSON.parse(json);
    const videoStream = data.streams[0];
    const codecName = videoStream.codec_name;
    const width = videoStream.width;
    const height = videoStream.height;
    const duration = parseFloat(data.format.duration);

    return {
        codecName,
        width,
        height,
        duration,
    };
}

export async function generateThumbnail(videoPath: string, thumbnailPath: string) {
    let output = await Deno.spawnAndWait(ffprobe, [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        videoPath,
    ]);

    if (output.code !== 0) {
        const errorMsg = new TextDecoder().decode(output.stderr);
        throw new Error(`Error executing ffprobe: ${errorMsg}, ${output.code}`);
    }

    // Get the video duration
    const duration = parseFloat(new TextDecoder().decode(output.stdout).trim());
    log.debug(`Video duration: ${duration} seconds`);

    // The 20% of the video duration
    const target = Math.floor(duration * 0.2);
    const targetWidth = 512;

    output = await Deno.spawnAndWait(ffmpeg, [
        "-ss",
        target + "",
        "-i",
        videoPath,
        "-t",
        "0.1",
        // Always take the primary video stream. Some files carry a cover art image as
        // another video stream, and ffmpeg prefers the one with the highest resolution,
        // which has no frame at the seek position.
        "-map",
        "0:v:0",
        "-vf",
        // Generate thumbnail's width is always fixed
        // SAR = Storage Aspect Ratio, some videos let's say original resolution is 1440x1080, but the video is 16:9, so the SAR is 1.3333
        // Width: 512px
        // Height Formula = Height * (512 / Width) * (1 / SAR)
        `scale=${targetWidth}:ih*(1/sar)*(${targetWidth}/iw)`,
        "-vframes",
        "1",
        thumbnailPath,
    ], {
        stdout: "null",
        stderr: "piped",
    });

    if (output.code !== 0) {
        const errorMsg = new TextDecoder().decode(output.stderr);
        log.error("Error executing ffmpeg:", errorMsg);
        throw new Error(`Error executing ffmpeg: ${output.code}`);
    }

    // ffmpeg can exit with code 0 without writing anything, e.g. when no frame exists
    // at the seek position. Without this check a missing file is served as a 404.
    let thumbnailSize = 0;
    try {
        thumbnailSize = (await Deno.stat(thumbnailPath)).size;
    } catch {
        thumbnailSize = 0;
    }
    if (thumbnailSize === 0) {
        const errorMsg = new TextDecoder().decode(output.stderr);
        log.error("Thumbnail was not generated:", errorMsg);
        throw new Error("Thumbnail was not generated");
    }
    log.debug(`Thumbnail generated at: ${thumbnailPath}`);
}

// From https://github.com/clsid2/mpc-hc/blob/develop/src/mpc-hc/MediaFormats.cpp
// Must be in lowercase
export const videoExtensions = [
    ".avi",
    ".mpg",
    ".mpeg",
    ".mpe",
    ".m1v",
    ".m2v",
    ".mpv2",
    ".mp2v",
    ".pva",
    ".evo",
    ".m2p",
    ".ts",
    ".tp",
    ".trp",
    ".m2t",
    ".m2ts",
    ".mts",
    ".rec",
    ".ssif",
    ".vob",
    ".ifo",
    ".mkv",
    ".mk3d",
    ".webm",
    ".mp4",
    ".m4v",
    ".mp4v",
    ".mpv4",
    ".hdmov",
    ".mov",
    ".3gp",
    ".3gpp",
    ".3g2",
    ".3gp2",
    ".flv",
    ".f4v",
    ".ogm",
    ".ogv",
    ".rm",
    ".rmvb",
    ".ram",
    ".wmv",
    ".wmp",
    ".wm",
    ".asf",
    ".smk",
    ".bik",
    ".fli",
    ".flc",
    ".flic",
    ".dsm",
    ".dsv",
    ".dsa",
    ".dss",
    ".ivf",
    ".divx",
    ".amv",
    ".mxf",
    ".dv",
    ".dav",
    ".mpls",
    ".bdmv",
    ".swf",
    // ".rar",  I don't like this
];

export function devLogTime(label: string) {
    if (!isDev()) {
        return;
    }
    console.time(label);
}

export function devLogTimeEnd(label: string) {
    if (!isDev()) {
        return;
    }
    console.timeEnd(label);
}

export function checkDenoVersion() {
    const requiredDenoVersion = "2.3.1";
    const denoVersion = semver.parse(Deno.version.deno);
    const targetVersion = semver.parse(requiredDenoVersion);

    // Check Deno version if >= 2.3.1
    if (semver.compare(denoVersion, targetVersion) < 0) {
        log.error("Your Deno version is " + Deno.version.deno);
        log.error(`Deno version >= ${requiredDenoVersion} is required.`);
        Deno.exit(1);
    }
}

export async function isFileLocked(filePath: string): Promise<boolean> {
    try {
        const file = await Deno.open(filePath, { write: true }); // Try opening for writing
        file.close(); // Close immediately if successful
        return false; // File is not locked
    } catch (err) {
        if (err instanceof Deno.errors.PermissionDenied || err instanceof Deno.errors.Busy) {
            return true; // File is locked
        }
        throw err; // Rethrow other unexpected errors
    }
}
