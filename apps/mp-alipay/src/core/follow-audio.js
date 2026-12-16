const zh = {
  connect: '正在连接讲解，请稍候', failed: '讲解未连接，请重试', reconnect: '重新连接',
  interrupted: '播放中断，请重新连接', recovering: '正在重新连接', paused: '已暂停，可重新连接继续',
  waiting: '已连接，到下一站自动讲解', arrival: '跟随中 · 到站自动讲解', checking: '正在确认续播位置', positionUnavailable: '暂时无法确认播放位置，请稍后重试',
  replay: '补听', hint: '到下一站时自动切换', loading: '正在加载讲解', manual: '关闭跟随车夫后可手动播放',
  retry: '秒后自动重试', route: '正在自动讲解', room: '车夫正在讲解', idle: '沿途趣事',
  delay: '距下一站较近，本段已暂停', waitingForLocation: '已连接，正在等待车夫定位', finishing: '正在确认末站播放进度',
  background: '后台播放', buffer: '播放延迟约 {seconds} 秒', offline: '讲解尚未连接', video: '正在播放视频', asking: '问答中，讲解暂歇',
  backgroundOn: '已开启后台播放，息屏或切换其他 App 也会继续播放', backgroundOff: '已关闭后台播放，息屏或切换其他 App 后暂停',
  diagnostics: '诊断', copyReport: '复制诊断记录', copied: '已复制诊断记录，不含登录凭证和音频地址',
  afterCall: '语音或通话结束后，可点击重新连接', inUse: '其他应用正在使用音频，讲解已暂停', resume: '音频已暂停，请点击重新连接继续收听'
};
const en = {
  connect: 'Connecting to audio…', failed: 'Could not connect. Please try again.', reconnect: 'Reconnect',
  interrupted: 'Audio interrupted. Please reconnect.', recovering: 'Reconnecting…', paused: 'Paused. Reconnect to listen.',
  waiting: 'Connected. Audio starts at the next stop.', arrival: 'Connected. Audio starts on arrival.', checking: 'Checking where to resume…', positionUnavailable: 'Couldn’t confirm your playback position. Please try again.',
  replay: 'Listen now', hint: 'Audio switches at the next stop.', loading: 'Loading audio…', manual: 'Turn off Follow Driver for manual playback.',
  retry: 's until automatic retry', route: 'Playing commentary', room: 'Driver speaking', idle: 'Along the way',
  delay: 'Paused because the next stop is near.', waitingForLocation: 'Connected. Waiting for the driver’s location.', finishing: 'Confirming playback of the final stop…',
  background: 'Background playback', buffer: 'Playback delay ≈ {seconds} s', offline: 'Audio not connected', video: 'Playing video', asking: 'Commentary paused for Q&A.',
  backgroundOn: 'Audio will keep playing when you lock your screen or switch apps.', backgroundOff: 'Audio will pause when you lock your screen or switch apps.',
  diagnostics: 'Logs', copyReport: 'Copy diagnostics', copied: 'Diagnostics copied without sign-in details or audio links.',
  afterCall: 'Tap Reconnect when your call ends.', inUse: 'Audio paused while another app is using it.', resume: 'Audio paused. Tap Reconnect to continue.'
};
const messages = {
  zh, en,
  ja: {
    connect: '音声に接続中…', failed: '接続できませんでした。もう一度お試しください。', reconnect: '再接続',
    interrupted: '音声が途切れました。再接続してください。', recovering: '再接続中…', paused: '一時停止中。再接続して再開できます。',
    waiting: '接続済み。次のスポットで解説が始まります。', arrival: '追跡中。到着すると解説が始まります。', checking: '再開位置を確認中…', positionUnavailable: '再生位置を確認できません。もう一度お試しください。',
    replay: '今すぐ聴く', hint: '次のスポットで自動的に切り替わります。', loading: '解説を読み込み中…', manual: '車夫の追跡をオフにすると手動で再生できます。',
    retry: '秒後に自動で再試行', route: '解説を再生中', room: '車夫が解説中', idle: '道中のこぼれ話',
    delay: '次のスポットが近いため一時停止しました。', waitingForLocation: '車夫の位置情報を待っています。', finishing: '最終スポットの再生を確認中…',
    background: 'バックグラウンド再生', buffer: '再生の遅れ 約{seconds}秒', offline: '音声未接続', video: '動画を再生中', asking: '質問中は解説を一時停止します。',
    backgroundOn: '画面ロック時や他のアプリ使用中も再生します。', backgroundOff: '画面ロック時や他のアプリ使用中は一時停止します。',
    diagnostics: '診断', copyReport: '診断記録をコピー', copied: 'ログイン情報と音声URLを除いて診断記録をコピーしました。',
    afterCall: '通話終了後に再接続してください。', inUse: '他のアプリが音声を使用しているため一時停止中です。', resume: '一時停止中。再接続して再開してください。'
  },
  ko: {
    connect: '오디오 연결 중…', failed: '연결하지 못했습니다. 다시 시도하세요.', reconnect: '다시 연결',
    interrupted: '재생이 끊겼습니다. 다시 연결하세요.', recovering: '다시 연결 중…', paused: '일시 정지됨. 다시 연결하여 들으세요.',
    waiting: '연결됨. 다음 지점에서 해설이 시작됩니다.', arrival: '따라가는 중 · 도착 시 자동 해설', checking: '재생 위치 확인 중…', positionUnavailable: '재생 위치를 확인할 수 없습니다. 잠시 후 다시 시도하세요.',
    replay: '지금 듣기', hint: '다음 지점에서 자동 전환됩니다.', loading: '해설 불러오는 중…', manual: '차부 따라가기를 끄면 직접 재생할 수 있습니다.',
    retry: '초 후 자동 재시도', route: '해설 재생 중', room: '차부 해설 중', idle: '길 위의 이야기',
    delay: '다음 지점이 가까워 일시 정지했습니다.', waitingForLocation: '차부의 위치를 기다리는 중입니다.', finishing: '마지막 지점 재생 확인 중…',
    background: '백그라운드 재생', buffer: '재생 지연 약 {seconds}초', offline: '오디오 연결 안 됨', video: '동영상 재생 중', asking: '질문 중에는 해설이 일시 정지됩니다.',
    backgroundOn: '화면을 잠그거나 다른 앱을 사용해도 재생됩니다.', backgroundOff: '화면을 잠그거나 다른 앱을 사용하면 일시 정지됩니다.',
    diagnostics: '진단', copyReport: '진단 기록 복사', copied: '로그인 정보와 오디오 주소를 제외한 진단 기록을 복사했습니다.',
    afterCall: '통화가 끝나면 다시 연결하세요.', inUse: '다른 앱이 오디오를 사용 중이라 일시 정지했습니다.', resume: '일시 정지됨. 다시 연결하여 계속 들으세요.'
  },
  yue: {
    connect: '連接緊講解，請稍候', failed: '連接唔到講解，請再試', reconnect: '重新連接',
    interrupted: '播放中斷，請重新連接', recovering: '重新連接緊', paused: '已暫停，可重新連接繼續聽',
    waiting: '已連接，到下一站自動講解', arrival: '跟隨中 · 到站自動講解', checking: '確認緊續播位置', positionUnavailable: '暫時確認唔到播放位置，請遲啲再試',
    replay: '補聽', hint: '到下一站會自動切換', loading: '載入緊講解', manual: '關閉「跟住車夫」就可以手動播放',
    retry: '秒後自動再試', route: '播放緊講解', room: '車夫講解緊', idle: '沿途趣事',
    delay: '就到下一站，呢段已暫停', waitingForLocation: '已連接，等緊車夫定位', finishing: '確認緊尾站播放進度',
    background: '背景播放', buffer: '播放延遲約 {seconds} 秒', offline: '講解未連接', video: '播放緊影片', asking: '問答中，講解暫停',
    backgroundOn: '鎖屏或者轉用其他 App 都會繼續播放', backgroundOff: '鎖屏或者轉用其他 App 就會暫停播放',
    diagnostics: '診斷', copyReport: '複製診斷記錄', copied: '已複製診斷記錄，唔包括登入資料同音訊網址',
    afterCall: '通話結束後可以撳「重新連接」', inUse: '其他 App 用緊音訊，講解已暫停', resume: '已暫停，請撳「重新連接」繼續聽'
  },
  es: {
    connect: 'Conectando al audio…', failed: 'No se pudo conectar. Inténtalo de nuevo.', reconnect: 'Reconectar',
    interrupted: 'Audio interrumpido. Vuelve a conectar.', recovering: 'Reconectando…', paused: 'En pausa. Vuelve a conectar para escuchar.',
    waiting: 'Conectado. El audio empezará en la próxima parada.', arrival: 'El audio empezará al llegar.', checking: 'Comprobando dónde continuar…', positionUnavailable: 'No se pudo confirmar la posición del audio. Inténtalo de nuevo.',
    replay: 'Escuchar ahora', hint: 'El audio cambiará en la próxima parada.', loading: 'Cargando audio…', manual: 'Desactiva «Seguir al conductor» para reproducir manualmente.',
    retry: ' s para el reintento automático', route: 'Reproduciendo narración', room: 'El conductor está hablando', idle: 'Historias del camino',
    delay: 'En pausa por la cercanía de la próxima parada.', waitingForLocation: 'Esperando la ubicación del conductor.', finishing: 'Confirmando la última parada…',
    background: 'Segundo plano', buffer: 'Retraso de audio ≈ {seconds} s', offline: 'Audio sin conexión', video: 'Reproduciendo vídeo', asking: 'Narración en pausa durante las preguntas.',
    backgroundOn: 'El audio seguirá al bloquear la pantalla o cambiar de aplicación.', backgroundOff: 'El audio se pausará al bloquear la pantalla o cambiar de aplicación.',
    diagnostics: 'Info', copyReport: 'Copiar diagnóstico', copied: 'Diagnóstico copiado sin credenciales ni enlaces de audio.',
    afterCall: 'Pulsa Reconectar al terminar la llamada.', inUse: 'Otra aplicación está usando el audio.', resume: 'En pausa. Pulsa Reconectar para continuar.'
  },
  fr: {
    connect: 'Connexion audio…', failed: 'Échec de la connexion. Réessayez.', reconnect: 'Reconnexion',
    interrupted: 'Audio interrompu. Reconnectez-vous.', recovering: 'Reconnexion…', paused: 'En pause. Reconnectez-vous pour écouter.',
    waiting: 'Connexion établie. Le commentaire reprendra au prochain arrêt.', arrival: 'Le commentaire commencera à l’arrivée.', checking: 'Vérification du point de reprise…', positionUnavailable: 'Position de lecture inconnue. Réessayez dans un instant.',
    replay: 'Écouter', hint: 'Le commentaire changera au prochain arrêt.', loading: 'Chargement du commentaire…', manual: 'Désactivez « Suivre le conducteur » pour lancer la lecture manuellement.',
    retry: ' s avant la prochaine tentative', route: 'Lecture du commentaire', room: 'Le conducteur parle', idle: 'Histoires en chemin',
    delay: 'Pause à l’approche du prochain arrêt.', waitingForLocation: 'En attente de la position du conducteur.', finishing: 'Vérification du dernier arrêt…',
    background: 'Arrière-plan', buffer: 'Décalage audio ≈ {seconds} s', offline: 'Audio déconnecté', video: 'Lecture de la vidéo', asking: 'Commentaire en pause pendant les questions.',
    backgroundOn: 'La lecture continue si vous verrouillez l’écran ou changez d’application.', backgroundOff: 'La lecture se met en pause si vous verrouillez l’écran ou changez d’application.',
    diagnostics: 'Info', copyReport: 'Copier le diagnostic', copied: 'Diagnostic copié sans identifiants ni liens audio.',
    afterCall: 'Touchez Reconnexion après votre appel.', inUse: 'Une autre application utilise l’audio.', resume: 'Lecture en pause. Touchez Reconnexion pour reprendre.'
  },
  ru: {
    connect: 'Подключение звука…', failed: 'Не удалось подключиться. Повторите попытку.', reconnect: 'Подключиться',
    interrupted: 'Звук прерван. Подключитесь снова.', recovering: 'Переподключение…', paused: 'Пауза. Подключитесь снова для прослушивания.',
    waiting: 'Подключено. Рассказ начнётся на следующей остановке.', arrival: 'Рассказ начнётся по прибытии.', checking: 'Проверяем место остановки…', positionUnavailable: 'Не удалось определить позицию. Повторите попытку позже.',
    replay: 'Прослушать', hint: 'На следующей остановке рассказ сменится.', loading: 'Загрузка аудио…', manual: 'Отключите «Следовать за водителем» для ручного управления.',
    retry: ' с до повторной попытки', route: 'Идёт воспроизведение рассказа', room: 'Водитель говорит', idle: 'Истории в пути',
    delay: 'Пауза перед следующей остановкой.', waitingForLocation: 'Ожидаем координаты водителя.', finishing: 'Проверяем последнюю остановку…',
    background: 'В фоне', buffer: 'Задержка звука ≈ {seconds} с', offline: 'Звук не подключён', video: 'Воспроизведение видео', asking: 'Рассказ приостановлен на время вопросов.',
    backgroundOn: 'При блокировке экрана или смене приложения звук продолжится.', backgroundOff: 'При блокировке экрана или смене приложения звук приостановится.',
    diagnostics: 'Лог', copyReport: 'Копировать отчёт', copied: 'Отчёт скопирован без данных входа и ссылок на аудио.',
    afterCall: 'Подключитесь снова после звонка.', inUse: 'Звук используется другим приложением.', resume: 'Пауза. Подключитесь снова, чтобы продолжить.'
  }
};
function copy(locale) { return messages[locale] || zh; }
function waitingStatus(state, messages, finalStop) {
  // 末站音频已发出但还在等待播放确认，此时不会有下一站。
  if (state.schedulerStatus === 'waiting-arrival' && finalStop
    && (state.queue || []).some(item => item.stageId === finalStop.id && item.status === 'emitted')) return messages.finishing;
  if (state.schedulerStatus === 'waiting-next-arrival') {
    return state.resume && state.resume.reason === 'insufficient-time' && state.replayableStageId ? messages.delay : messages.waiting;
  }
  if (state.schedulerStatus === 'resume-evaluating') return messages.checking;
  if (['decoding', 'route-playing'].includes(state.schedulerStatus) || state.status === 'ready' && state.stageId) return messages.loading;
  // 到站服务先校验定位时效和精度，再判断重复。两次轮询可能读到同一个有效采样。
  if (state.schedulerStatus === 'waiting-arrival' && state.arrival && !['valid', 'duplicate-or-out-of-order'].includes(state.arrival.status)) return messages.waitingForLocation;
  return messages.arrival;
}
module.exports = { copy, waitingStatus };
