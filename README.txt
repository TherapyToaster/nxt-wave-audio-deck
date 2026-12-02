NXT WAVE AUDIO DECK — CHROME BETA 0.9.1

INSTALL ON DESKTOP CHROME

1. Download and extract the beta ZIP. Do not select the ZIP in Chrome.
2. Move the extracted folder to a location you will keep, such as Documents/NXT-Audio-Deck-Beta. Open that folder and confirm manifest.json is directly inside it.
3. Open chrome://extensions in Chrome and turn on Developer mode.
4. Click Load unpacked and select the folder containing manifest.json.
5. Confirm the entry says NXT Wave Audio Deck Beta, version 0.9.1, with this ID:
   madaaadmeibbfcebefgpcdokcbnoncgi
6. Pin the extension from Chrome's Extensions menu, open X, and click the deck's extension button. Reload an already-open X tab after installation.

If you previously used another development build, disable that old entry before opening the beta. Keep its folder and installation; do not delete it. The beta has a new shared identity. Previous local tracks, soundboards, playlists and sign-in are not automatically copied. Reimport your audio into the beta. Your account's existing grants remain on the server.

SIGN IN

Open Tools > Account & plans > Sign in. Enter your email, check the consent box, and click Email sign-in code. Enter the newest six-digit email code on the Email code screen and click Confirm sign-in. Signing into the owner website is separate from signing into the deck.

Free users receive 3 saved audio uploads and 10 streaming minutes per rolling 24 hours. Included time recovers as older usage leaves the rolling window. Microphone and eligible uploaded-file playback are available without buying a plan. Verified sign-in is required for linked or shared streaming.

If the person inviting you provides a team access code, choose Access code in the account dropdown and redeem it after signing in. Your email must be approved for that code. A team access code is different from the six-digit email sign-in code. Never use or share an owner key. Refresh is enabled only after the deck has a signed-in session. If the device limit appears, use the device replacement option for an old installation you no longer use.

USE THE DECK

Join an X Space as a speaker. The deck attempts to connect automatically when one supported outgoing microphone channel is available. Confirm your microphone and music with a listener. Use headphones.

Playlists: current queue and saved playlists, subject to plan access.
Tracks: upload songs, choose folders, mark favorites, queue tracks and assign pads.
Stream: share another tab's audio or play a direct HTTPS audio-file link. In Chrome's source picker, choose the tab and enable Share tab audio. Spotify, Apple Music and YouTube page links are not direct audio files; use tab sharing for those sources.
Pads: play clips, upload sounds, record/trim a clip, and save named soundboard sets. Soundboard features require Studio, Unlimited or active full-access grants.

The microphone, music and output levels, routing, playback, fade and MUTE ALL stay available above/below the active feature. The minus icon minimizes the deck without stopping playback. Connection status is at the bottom. Drag the deck using Move deck. Use Connection under Tools for recovery.

PAD SHORTCUTS

Mac: Option plus physical keys 1 through 8.
Windows/Linux: Alt plus physical keys 1 through 8.
Option/Alt plus Escape mutes output.

Shortcuts work while focused in the deck or its containing X tab, including with the deck minimized. They do not run in text fields or editable posts, unrelated tabs, or other applications. Assign a sound to a pad first.

RECORD AND TRIM

Open Pads > Add sounds > Record / trim a clip. The recorder opens in its own window. Click Choose tab & record, choose the X Space tab and enable Share tab audio. Stop recording after the moment. Each take is limited to two minutes. Drag waveform markers, use sliders, or enter start/end times. Preview on headphones, name it, select a pad and Save to soundboard. Existing files can also be opened for trimming. Saved clips use the current upload slots and limits. Update a saved soundboard set in the deck if you want the new pad preserved in that set.

Capture requires your own selection in Chrome's native picker. Live X recording is an experimental beta feature and needs testing on your actual computer. Recording is separate from rebroadcasting and does not automatically send captured sound into the Space. It does not consume the rebroadcast streaming allowance.

KEEP YOUR DATA WHEN UPDATING

Replace the files in this same beta folder with the next beta package, then click Reload on the existing extension entry and reload X. Do not remove/reinstall the beta or change its public identity. Browser-profile changes and different extension identities have separate local data. No automatic cloud audio sync is provided.

GET HELP

If you see Origin rejected, confirm the exact beta ID above and ask the inviter whether the one-time beta server authorization has been completed. Do not send private keys, email sign-in codes or account credentials.

If audio does not reach listeners, check X's own microphone mute, speaker status, deck output and Connection status. Re-share if Chrome ended a capture session. Keep this build marked as beta and retain a normal microphone fallback for a live Space.

To report a bug, send the inviter your deck version, computer operating system, Chrome version, what you were doing, the exact error, whether a listener heard the issue, and whether it repeats after reloading X. Diagnostics under Tools can help; audio files are not included in that export. Review diagnostics or screenshots before sharing.

Payments are not enabled by this beta release. Do not expect subscription or extra-time checkout to work until merchant billing is separately configured.

BUILD NOTES (rebuilt deck UI)
The deck panel (ui/) was rebuilt from the engine's message protocol. Plans: paste a license token from your NXT Wave account under Tools > Account & plans; the engine verifies its signature locally. No license is built in. The free 10-minute rolling streaming allowance is tracked locally in this browser profile. Email sign-in, devices, access codes and server-side usage sync are not part of this rebuilt panel.
