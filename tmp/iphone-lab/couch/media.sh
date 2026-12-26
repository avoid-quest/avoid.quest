#!/bin/bash
# media.sh <folder>: the lab's own media. Every item hums its own note, so a recording says which one is heard.
set -e; O=$1; mkdir -p "$O/hls" "$O/tv"; F="ffmpeg -hide_banner -loglevel error -y"
song() { $F -f lavfi -i "sine=frequency=$2:sample_rate=44100:duration=$3" -af "volume=-3dB" -ac 2 -b:a 128k "$O/$1.mp3"; }
song song-a 440 40; song song-b 587 40; song song-c 740 40; song short-a 494 9; song short-b 659 9; song long 523 420; song station 880 60
film() { # film <name> <hertz> <seconds> <color> <size>
  $F -f lavfi -i "color=c=$4:s=$5:r=25:d=$3" -f lavfi -i "testsrc2=s=320x180:r=25:d=$3" -f lavfi -i "sine=frequency=$2:sample_rate=48000:duration=$3" -filter_complex "[0][1]overlay=(W-w)/2:(H-h)/2" -af "volume=-3dB" -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 50 -c:a aac -b:a 128k -ac 2 -movflags +faststart "$O/$1.mp4"; }
# Small pictures: a runner has no graphics card.
film film 1047 120 navy 640x360; film film-b 1319 60 darkgreen 640x360; film short-film 988 9 maroon 640x360; film upright 1175 60 purple 360x640
# Picture and sound apart, as YouTube has them
$F -i "$O/film.mp4" -an -c copy -movflags +faststart "$O/apart-picture.mp4"; $F -f lavfi -i "sine=frequency=1568:sample_rate=48000:duration=120" -af "volume=-3dB" -ac 2 -c:a aac -b:a 128k -movflags +faststart "$O/apart-sound.m4a"
$F -f lavfi -i "color=c=teal:s=640x360:r=25:d=120" -f lavfi -i "sine=frequency=1760:sample_rate=48000:duration=120" -af "volume=-3dB" -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 50 -c:a aac -b:a 128k -ac 2 -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_filename "$O/hls/f%03d.ts" "$O/hls/f.m3u8"
printf 'WEBVTT\n\n00:00:01.000 --> 00:01:50.000\nA line of subtitles\n' > "$O/en.vtt"
ls -la "$O" | awk '{print $5,$9}'
