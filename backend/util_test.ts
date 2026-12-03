import { assertEquals } from "jsr:@std/assert@^1.0.16";
import { escapeString, generateThumbnail, getRFEHash, getShortHash, getVideoInfo, isSamePath, isSubPath } from "./util.ts";
import * as fs from "@std/fs";
import * as path from "@std/path";

Deno.test("test escapeString", () => {
    let str = "C:\\Program Files\\My App\\myapp.exe";
    let escapedStr = escapeString(str);
    assertEquals(escapedStr, `"C:\\Program Files\\My App\\myapp.exe"`);

    // Test with quotes in the string
    str = 'C:\\Program Files\\My App\\"myapp.exe"';
    escapedStr = escapeString(str);
    assertEquals(escapedStr, `"C:\\Program Files\\My App\\""myapp.exe"""`);
});

Deno.test("test getRFEHash", () => {
    let expected = "ofa9Jmo2014n";
    let path = "C:\\uptime kuma.mp4";
    let actual = getRFEHash(path);
    assertEquals(actual, expected);
});

Deno.test("test getShortHash", () => {
    const data = new TextEncoder().encode("test");
    const hash = getShortHash(data);
    assertEquals(typeof hash, "string");
    assertEquals(hash.length, 12);
    // Same input should produce same hash
    assertEquals(getShortHash(data), hash);
});

Deno.test("test isSubPath", () => {
    assertEquals(isSubPath("/home/user", "/home/user/documents/file.txt"), true);
    assertEquals(isSubPath("/home/user", "/home/user"), false);
    assertEquals(isSubPath("/home/user", "/home/other/file.txt"), false);
    assertEquals(isSubPath("/home/user", "/tmp/file.txt"), false);
    assertEquals(isSubPath("C:\\Videos", "C:\\Videos\\Anime\\episode.mkv"), true);
    assertEquals(isSubPath("C:\\Videos", "C:\\Other\\file.txt"), false);
});

Deno.test("test isSamePath", () => {
    assertEquals(isSamePath("/home/user", "/home/user"), true);
    assertEquals(isSamePath("/home/user", "/home/other"), false);
    assertEquals(isSamePath("C:\\Videos", "C:\\Videos"), true);
});

// Test generateThumbnail
// It requires ffmpeg and a video to test, so it is ignored by default
// Change "ignore" to "only" to run the test
Deno.test.ignore("test generateThumbnail", async () => {
    const path = "C:\\uptime kuma.mp4";
    const thumbnailPath = "img.jpg";
    await generateThumbnail(path, thumbnailPath);

    // Check if the thumbnail file exists
    const fileExists = await fs.exists(thumbnailPath);

    assertEquals(fileExists, true);

    // Clean up the thumbnail file
    await Deno.remove(thumbnailPath);
});

Deno.test.ignore("test getVideoInfo", async () => {
    const path = "E:\\Dropbox\\My Videos\\mp4.avi";
    const result = await getVideoInfo(path);
    console.log(result);
});

// Regression test: some releases embed a large cover art image as a second video
// stream. ffmpeg's default stream selection prefers it because of its resolution,
// which yields no frame at the seek position and therefore no thumbnail at all.
const ffmpegPath = "./tools/ffmpeg/bin/ffmpeg.exe";

async function runFfmpeg(args: string[]) {
    const output = await new Deno.Command(ffmpegPath, {
        args: args,
        stdout: "null",
        stderr: "piped",
    }).output();
    if (!output.success) {
        throw new Error(new TextDecoder().decode(output.stderr));
    }
}

Deno.test({
    name: "test generateThumbnail with cover art stream",
    ignore: !(await fs.exists(ffmpegPath)),
    async fn() {
        const tmpDir = await Deno.makeTempDir();
        try {
            const coverPath = path.join(tmpDir, "cover.jpg");
            const mainPath = path.join(tmpDir, "main.mkv");
            const videoPath = path.join(tmpDir, "video-with-cover.mkv");
            const thumbnailPath = path.join(tmpDir, "thumb.jpg");

            // A cover image that is bigger than the video itself
            await runFfmpeg(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=2000x3000:d=1", "-frames:v", "1", coverPath]);
            // A normal 6 seconds video
            await runFfmpeg(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10", "-t", "6", "-c:v", "mpeg4", mainPath]);
            // Both as video streams in one file, cover art second
            await runFfmpeg(["-v", "error", "-y", "-i", mainPath, "-i", coverPath, "-map", "0:v", "-map", "1:v", "-c", "copy", videoPath]);

            await generateThumbnail(videoPath, thumbnailPath);

            const stat = await Deno.stat(thumbnailPath);
            assertEquals(stat.size > 0, true);
        } finally {
            await Deno.remove(tmpDir, { recursive: true });
        }
    },
});

Deno.test({
    name: "test generateThumbnail throws when no thumbnail is written",
    ignore: !(await fs.exists(ffmpegPath)),
    async fn() {
        const tmpDir = await Deno.makeTempDir();
        try {
            const videoPath = path.join(tmpDir, "not-a-video.mkv");
            const thumbnailPath = path.join(tmpDir, "thumb.jpg");
            await Deno.writeTextFile(videoPath, "this is not a video");

            let error: Error | null = null;
            try {
                await generateThumbnail(videoPath, thumbnailPath);
            } catch (e) {
                error = e as Error;
            }
            assertEquals(error instanceof Error, true);
        } finally {
            await Deno.remove(tmpDir, { recursive: true });
        }
    },
});
