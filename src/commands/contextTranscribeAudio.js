const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ContextMenuCommandBuilder, ApplicationCommandType, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { transcribeAudio } = require('../utils/transcriber');
const { getTranscriptionConfig } = require('../utils/aiProvider');
const { errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');
const db = require('../db/database');
const config = require('../config/bot');

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|opus|m4a|flac|webm|aac|oga)$/i;

function findAudioAttachment(message) {
    if (!message?.attachments?.size) return null;
    for (const att of message.attachments.values()) {
        const ct = String(att.contentType || '').toLowerCase();
        const name = String(att.name || '');
        if (ct.startsWith('audio/') || AUDIO_EXT_RE.test(name)) {
            return att;
        }
    }
    return null;
}

function convertToMp3(inputPath, outputPath) {
    const ffmpegPath = require('ffmpeg-static');
    return new Promise((resolve, reject) => {
        const ff = spawn(ffmpegPath, [
            '-y',
            '-i', inputPath,
            '-vn',
            '-ac', '1',
            '-ar', '16000',
            '-c:a', 'libmp3lame',
            '-q:a', '4',
            outputPath
        ]);
        let stderr = '';
        ff.stderr.on('data', d => { stderr += d.toString(); });
        ff.on('error', reject);
        ff.on('close', code => {
            if (code === 0 && fs.existsSync(outputPath)) resolve(outputPath);
            else reject(new Error(`ffmpeg conversion failed (code ${code}): ${stderr.slice(-180)}`));
        });
    });
}

module.exports = {
    data: new ContextMenuCommandBuilder()
        .setName('Transcribe Audio')
        .setType(ApplicationCommandType.Message),

    cooldown: 5,

    async execute(interaction, client) {
        const guildId = interaction.guildId;
        const aiCfg = getTranscriptionConfig();
        if (!aiCfg) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'record.aiNotConfigured')
                )],
                flags: 'Ephemeral'
            });
        }

        const attachment = findAudioAttachment(interaction.targetMessage);
        if (!attachment) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'transcribeAudio.noAudio')
                )],
                flags: 'Ephemeral'
            });
        }

        if (attachment.size && attachment.size > MAX_AUDIO_BYTES) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'transcribeAudio.tooLarge', { maxMb: 25 })
                )],
                flags: 'Ephemeral'
            });
        }

        await interaction.deferReply();

        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-ctx-audio-'));
        try {
            const res = await fetch(attachment.url);
            if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > MAX_AUDIO_BYTES) {
                throw new Error(tg(client, guildId, 'transcribeAudio.tooLarge', { maxMb: 25 }));
            }

            const ext = path.extname(attachment.name || '.ogg') || '.ogg';
            const rawPath = path.join(tmpDir, `input${ext}`);
            fs.writeFileSync(rawPath, buf);

            const mp3Path = ext.toLowerCase() === '.mp3'
                ? rawPath
                : await convertToMp3(rawPath, path.join(tmpDir, 'converted.mp3'));

            const transcript = await transcribeAudio(mp3Path);
            if (!transcript || !transcript.trim()) {
                return interaction.editReply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'transcribeAudio.title'),
                        tg(client, guildId, 'record.emptyTranscript')
                    )]
                });
            }

            if (guildId) {
                await Promise.resolve(db.logVoiceEvent(guildId, 'audio_transcribed', {
                    userId: interaction.user.id,
                    channelId: interaction.channelId,
                    meta: {
                        fileName: attachment.name || 'voice-message',
                        author: interaction.targetMessage?.author?.tag || 'unknown',
                        words: transcript.trim().split(/\s+/).length
                    }
                })).catch(() => {});
            }

            const authorTag = interaction.targetMessage?.author?.displayName
                || interaction.targetMessage?.author?.username
                || 'Unknown';
            const files = [];
            let description = transcript.trim();
            if (description.length > 3800) {
                files.push(new AttachmentBuilder(Buffer.from(description, 'utf8'), {
                    name: `${path.parse(attachment.name || 'voice-message').name}-transcript.txt`
                }));
                description = `${description.slice(0, 3750)}…`;
            }

            const embed = new EmbedBuilder()
                .setColor(config.embedColors.primary)
                .setTitle(tg(client, guildId, 'transcribeAudio.title'))
                .setDescription(description)
                .addFields(
                    { name: tg(client, guildId, 'transcribeAudio.authorField'), value: authorTag, inline: true },
                    { name: tg(client, guildId, 'transcribeAudio.fileField'), value: attachment.name || 'voice-message.ogg', inline: true }
                )
                .setFooter({ text: `${aiCfg.displayName} (${aiCfg.model})` })
                .setTimestamp();

            return interaction.editReply({ embeds: [embed], files });
        } catch (err) {
            if (guildId) {
                await Promise.resolve(db.logVoiceEvent(guildId, 'audio_transcribe_failed', {
                    userId: interaction.user.id,
                    channelId: interaction.channelId,
                    meta: {
                        fileName: attachment.name || 'voice-message',
                        error: String(err.message || 'Unknown error').slice(0, 160)
                    }
                })).catch(() => {});
            }
            return interaction.editReply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'transcribeAudio.failed', { error: err.message })
                )]
            });
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    }
};
