const { tourMessages } = require('../shared/tourMessages');
const { roomMessages } = require('../shared/translation-room-messages');

const messages = {
  zh: {
    me: '我的', heading: '我的寻迹', title: '把故事，留在途中。', traveler: '漫游者', guest: '游客身份', account: '寻迹账号',
    login: '授权登录', logout: '退出登录', edit: '编辑资料', nickname: '昵称', country: '国家 / 地区', save: '保存资料', saved: '资料已保存',
    trips: '我的旅程', routes: '返回路线列表', postcards: '电子明信片与旅行册', createPostcard: '制作电子明信片',
    preferences: '偏好设置', language: '讲解语言', voice: '问答音色', voiceHint: '填写音色 ID，留空跟随当前讲解员', saveVoice: '保存音色', voiceSaved: '音色设置已保存',
    privacy: '隐私说明与权限', clear: '清除本机漫游记录', probe: '锁屏音频验证', cleared: '本机记录已清除',
    logoutPrompt: '退出当前账号？再次进入将以游客身份浏览。', clearPrompt: '清除本机的漫游历史和讲解断点？服务端行程进度会保留。',
    syncFailed: '房间语言同步失败，返回导览后将重试', switching: '正在切换讲解语言…'
  },
  en: {
    me: 'Me', heading: 'My account', title: 'Keep the stories from your journey.', traveler: 'Traveler', guest: 'Guest', account: 'Path Seeker account',
    logout: 'Sign out', edit: 'Edit profile', nickname: 'Nickname', country: 'Country / Region', save: 'Save profile', saved: 'Profile saved',
    trips: 'My trips', routes: 'Back to routes', postcards: 'Postcards and travel albums', createPostcard: 'Create a postcard',
    preferences: 'Preferences', language: 'Tour language', voice: 'Q&A voice', voiceHint: 'Voice ID (blank for the current guide)', saveVoice: 'Save voice', voiceSaved: 'Voice saved',
    privacy: 'Privacy and permissions', clear: 'Clear local trip history', probe: 'Test lock screen audio', cleared: 'Local history cleared',
    logoutPrompt: 'Sign out? You’ll browse as a guest next time.', clearPrompt: 'Clear trip history and audio bookmarks on this device? Your trip progress will stay on the server.',
    syncFailed: 'Couldn’t update the room language. We’ll retry when you return to the tour.', switching: 'Switching tour language…'
  },
  ja: {
    me: 'マイページ', heading: 'マイページ', title: '旅の物語を、思い出に。', traveler: '旅人', guest: 'ゲスト', account: 'Path Seeker アカウント',
    logout: 'ログアウト', edit: 'プロフィール編集', nickname: 'ニックネーム', country: '国・地域', save: '保存', saved: 'プロフィールを保存しました',
    trips: '私の旅', routes: 'ルート一覧に戻る', postcards: '絵はがきと旅のアルバム', createPostcard: '絵はがきを作成',
    preferences: '設定', language: '解説言語', voice: '質問への回答音声', voiceHint: '音声ID（空欄で現在のガイド）', saveVoice: '音声を保存', voiceSaved: '音声を保存しました',
    privacy: 'プライバシーと権限', clear: '端末の旅行履歴を消去', probe: '画面ロック時の音声テスト', cleared: '端末の履歴を消去しました',
    logoutPrompt: 'ログアウトしますか？次回はゲストとして閲覧します。', clearPrompt: 'この端末の旅行履歴と再生位置を消去しますか？サーバーの進捗は保持されます。',
    syncFailed: 'ルームの言語を更新できませんでした。ガイドに戻ると再試行します。', switching: '解説言語を変更中…'
  },
  ko: {
    me: '내 정보', heading: '내 계정', title: '여행의 이야기를 간직하세요.', traveler: '여행자', guest: '게스트', account: 'Path Seeker 계정',
    logout: '로그아웃', edit: '프로필 편집', nickname: '닉네임', country: '국가 / 지역', save: '프로필 저장', saved: '프로필을 저장했습니다.',
    trips: '내 여행', routes: '경로 목록으로 돌아가기', postcards: '엽서와 여행 앨범', createPostcard: '엽서 만들기',
    preferences: '환경 설정', language: '해설 언어', voice: '질문 답변 음성', voiceHint: '음성 ID (비워 두면 현재 가이드)', saveVoice: '음성 저장', voiceSaved: '음성을 저장했습니다.',
    privacy: '개인정보 및 권한', clear: '기기의 여행 기록 지우기', probe: '잠금 화면 오디오 테스트', cleared: '기기 기록을 지웠습니다.',
    logoutPrompt: '로그아웃할까요? 다음에는 게스트로 이용합니다.', clearPrompt: '이 기기의 여행 기록과 재생 위치를 지울까요? 서버의 여행 진행 상황은 유지됩니다.',
    syncFailed: '방 언어를 변경하지 못했습니다. 투어로 돌아가면 다시 시도합니다.', switching: '해설 언어 변경 중…'
  },
  yue: {
    me: '我的', heading: '我嘅尋迹', title: '留低沿途嘅故事。', traveler: '漫遊者', guest: '遊客身份', account: '尋迹帳戶',
    logout: '登出', edit: '編輯資料', nickname: '暱稱', country: '國家 / 地區', save: '儲存資料', saved: '資料已儲存',
    trips: '我嘅旅程', routes: '返回路線列表', postcards: '電子明信片同旅行冊', createPostcard: '製作電子明信片',
    preferences: '偏好設定', language: '講解語言', voice: '問答聲線', voiceHint: '填音色 ID，留空就用而家嘅講解員', saveVoice: '儲存聲線', voiceSaved: '聲線已儲存',
    privacy: '私隱說明同權限', clear: '清除本機漫遊記錄', probe: '鎖屏音訊測試', cleared: '本機記錄已清除',
    logoutPrompt: '登出目前帳戶？下次會以遊客身份瀏覽。', clearPrompt: '清除本機漫遊記錄同播放位置？伺服器會保留旅程進度。',
    syncFailed: '同步唔到房間語言，返到導覽會再試', switching: '切換緊講解語言…'
  },
  fr: {
    me: 'Moi', heading: 'Mon compte', title: 'Gardez les récits de votre voyage.', traveler: 'Voyageur', guest: 'Invité', account: 'Compte Path Seeker',
    logout: 'Déconnexion', edit: 'Modifier le profil', nickname: 'Pseudo', country: 'Pays ou région', save: 'Enregistrer le profil', saved: 'Profil enregistré',
    trips: 'Mes voyages', routes: 'Retour aux parcours', postcards: 'Cartes postales et albums', createPostcard: 'Créer une carte postale',
    preferences: 'Préférences', language: 'Langue du guide', voice: 'Voix des réponses', voiceHint: 'ID vocal (vide pour garder le guide)', saveVoice: 'Enregistrer la voix', voiceSaved: 'Voix enregistrée',
    privacy: 'Confidentialité et autorisations', clear: 'Effacer l’historique local', probe: 'Tester le son écran verrouillé', cleared: 'Historique local effacé',
    logoutPrompt: 'Se déconnecter ? Vous reviendrez en tant qu’invité.', clearPrompt: 'Effacer l’historique et les positions de lecture sur cet appareil ? Votre progression restera sur le serveur.',
    syncFailed: 'Échec du changement de langue du salon. Nouvel essai au retour au parcours.', switching: 'Changement de langue…'
  },
  es: {
    me: 'Yo', heading: 'Mi cuenta', title: 'Guarda las historias del viaje.', traveler: 'Viajero', guest: 'Invitado', account: 'Cuenta de Path Seeker',
    logout: 'Cerrar sesión', edit: 'Editar perfil', nickname: 'Apodo', country: 'País o región', save: 'Guardar perfil', saved: 'Perfil guardado',
    trips: 'Mis viajes', routes: 'Volver a las rutas', postcards: 'Postales y álbumes de viaje', createPostcard: 'Crear una postal',
    preferences: 'Preferencias', language: 'Idioma de la guía', voice: 'Voz de las respuestas', voiceHint: 'ID de voz (en blanco para usar la guía)', saveVoice: 'Guardar voz', voiceSaved: 'Voz guardada',
    privacy: 'Privacidad y permisos', clear: 'Borrar historial local', probe: 'Probar audio con pantalla bloqueada', cleared: 'Historial local borrado',
    logoutPrompt: '¿Cerrar sesión? Volverás como invitado.', clearPrompt: '¿Borrar el historial y las posiciones de audio de este dispositivo? El servidor conservará el progreso.',
    syncFailed: 'No se pudo cambiar el idioma de la sala. Se reintentará al volver a la ruta.', switching: 'Cambiando el idioma…'
  },
  ru: {
    me: 'Я', heading: 'Мой профиль', title: 'Сохраните истории путешествия.', traveler: 'Путешественник', guest: 'Гость', account: 'Аккаунт Path Seeker',
    logout: 'Выйти', edit: 'Изменить профиль', nickname: 'Имя', country: 'Страна или регион', save: 'Сохранить профиль', saved: 'Профиль сохранён',
    trips: 'Мои поездки', routes: 'К списку маршрутов', postcards: 'Открытки и альбомы', createPostcard: 'Создать открытку',
    preferences: 'Настройки', language: 'Язык экскурсии', voice: 'Голос для ответов', voiceHint: 'ID голоса (пусто для голоса гида)', saveVoice: 'Сохранить голос', voiceSaved: 'Голос сохранён',
    privacy: 'Конфиденциальность и разрешения', clear: 'Очистить историю на устройстве', probe: 'Проверить звук при блокировке', cleared: 'История на устройстве очищена',
    logoutPrompt: 'Выйти из аккаунта? В следующий раз вы войдёте как гость.', clearPrompt: 'Удалить историю и позиции воспроизведения на устройстве? Прогресс сохранится на сервере.',
    syncFailed: 'Не удалось сменить язык комнаты. Повторим при возврате к экскурсии.', switching: 'Меняем язык экскурсии…'
  }
};

function meMessages(locale) {
  const { login, retry, loading, confirm, cancel } = tourMessages(locale);
  const { languageLimit } = roomMessages(locale);
  return { login, retry, loading, confirm, cancel, languageLimit, ...messages[locale] };
}

module.exports = meMessages;
