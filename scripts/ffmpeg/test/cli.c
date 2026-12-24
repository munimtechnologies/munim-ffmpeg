/*
 * The in-process core as a command-line program, so a build can be tried
 * without an app:
 *
 *   cli ffmpeg -i in.mp4 out.mp4
 *   cli ffprobe -show_format in.mp4
 *   cli ffmpeg … --then ffmpeg … --then ffprobe …
 *
 * The last form makes several runs in one process, which is what an app does
 * and what the reset hooks in fftools-hooks.sh are for. Exits with the first
 * return code that is not 0.
 */
#include <stdio.h>
#include <string.h>

#include "munim_ffmpeg_core.h"

static void on_log(void *context, const char *message)
{
    fputs(message, stderr);
}

static void on_statistics(void *context, double time_ms, double size_bytes,
                          double bitrate_kbits, double speed, double frame,
                          double fps, double quality)
{
}

int main(int argc, char **argv)
{
    munim_ffmpeg_set_callbacks(on_log, on_statistics, NULL);

    int start = 1;
    while (start < argc) {
        int end = start;
        while (end < argc && strcmp(argv[end], "--then")) end++;

        const char *const *arguments = (const char *const *)argv + start + 1;
        int count = end - start - 1;
        int ret;
        if (!strcmp(argv[start], "ffprobe"))
            ret = munim_ffmpeg_probe(count, arguments, "/dev/stdout");
        else
            ret = munim_ffmpeg_execute(count, arguments, NULL);
        if (ret) return ret;
        start = end + 1;
    }
    return 0;
}
