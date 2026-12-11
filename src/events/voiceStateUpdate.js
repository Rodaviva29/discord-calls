module.exports = {
    name: 'voiceStateUpdate',
    once: false,
    async execute(oldState, newState, client) {
        if (!client.channelManager) return;

        const member = newState.member || oldState.member;
        if (!member || member.user.bot) return;

        try {
            if (newState.channelId && newState.channelId !== oldState.channelId) {
                await client.channelManager.handleJoin(newState);
            }

            if (oldState.channelId && oldState.channelId !== newState.channelId) {
                await client.channelManager.handleLeave(oldState);
            }
        } catch (error) {
            console.error('Error handling voiceStateUpdate:', error);
        }

        try {
            await handleRecording(oldState, newState, client);
        } catch (error) {
            console.error('Error handling recording state:', error);
        }
    }
};

async function handleRecording(oldState, newState, client) {
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    const guildState = client.getGuildState(guild.id);
    const config = guildState.recordingConfig;
    const recorder = guildState.voiceRecorder || (config ? client.getVoiceRecorder(guild.id) : null);
    if (!recorder) return;

    const member = newState.member || oldState.member;
    if (member?.user?.bot) return;

    // 1. Handle active recording channel (works for BOTH auto and on-demand recordings)
    const activeChannelId = recorder.getActiveChannelId();
    if (recorder.isRecording() && activeChannelId) {
        if (newState.channelId === activeChannelId && oldState.channelId !== activeChannelId) {
            recorder.addUser(member.id);
            return;
        }

        if (oldState.channelId === activeChannelId && newState.channelId !== activeChannelId) {
            recorder.removeUser(member.id);
            const channel = oldState.guild.channels.cache.get(activeChannelId);
            const humanMembers = channel ? channel.members.filter(m => !m.user.bot) : null;

            if (humanMembers && humanMembers.size === 0) {
                const destId = recorder.targetLogChannelId || config?.threadId || config?.channelId;
                await recorder.stopRecording(destId);
            }
            return;
        }
    }

    // 2. Auto-recording trigger when no recording is active
    if (!config?.voiceChannelId) return;
    const targetChannelId = config.voiceChannelId;

    if (newState.channelId === targetChannelId && oldState.channelId !== targetChannelId) {
        if (!recorder.isBusy()) {
            const channel = newState.guild.channels.cache.get(targetChannelId);
            if (channel) {
                await recorder.startRecording(channel, {
                    logChannelId: config.threadId || config.channelId,
                    mode: 'auto'
                });
            }
        }
    }

    if (oldState.channelId === targetChannelId && newState.channelId !== targetChannelId && !recorder.isBusy()) {
        const channel = oldState.guild.channels.cache.get(targetChannelId);
        const humanMembers = channel ? channel.members.filter(m => !m.user.bot) : null;
        if (humanMembers && humanMembers.size === 0) {
            const { getVoiceConnection } = require('@discordjs/voice');
            const existingConnection = getVoiceConnection(oldState.guild.id);
            if (existingConnection) {
                existingConnection.destroy();
                console.log('[Voice] Disconnected bot from empty channel (fallback).');
            }
        }
    }
}
