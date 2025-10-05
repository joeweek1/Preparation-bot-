const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const config = require('./config.json');
const fs = require('fs');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ]
});

// تخزين البيانات
const attendance = new Map();
const leaveRequests = [];
const resignationRequests = [];
const attendanceLogs = [];
const unconfirmedLogs = [];

client.once('ready', () => {
  console.log(`✅ البوت جاهز! تم تسجيل الدخول كـ ${client.user.tag}`);
  startAttendanceCheck();
});

// نظام التحقق من الحضور
function startAttendanceCheck() {
  setInterval(() => {
    const now = Date.now();
    
    attendance.forEach((data, userId) => {
      if (!data.loginTime) return;
      
      const minutesPassed = Math.floor((now - data.loginTime) / 60000);
      
      // بعد ساعتين نطلب التأكيد
      if (minutesPassed >= config.attendance.confirmationTimeMinutes && !data.needsConfirmation) {
        sendConfirmationRequest(userId);
        data.needsConfirmation = true;
        data.confirmationTime = now;
      }
      
      // تسجيل خروج تلقائي بعد انتهاء وقت التأكيد
      if (data.needsConfirmation && data.confirmationTime) {
        const confirmMinutes = Math.floor((now - data.confirmationTime) / 60000);
        if (confirmMinutes >= config.attendance.confirmationWindowMinutes) {
          autoLogout(userId, minutesPassed);
        }
      }
    });
  }, 60000);
}

async function sendConfirmationRequest(userId) {
  try {
    const user = await client.users.fetch(userId);
    
    const embed = new EmbedBuilder()
      .setTitle('⏰ تأكيد الحضور')
      .setDescription(config.messages.confirmationRequest)
      .setColor(config.colors.warning)
      .setTimestamp();
    
    const row = new ActionRowBuilder()
      .addComponents(
        new ButtonBuilder()
          .setCustomId('confirm_presence')
          .setLabel('✅ أنا موجود')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('cancel_presence')
          .setLabel('❌ غير موجود')
          .setStyle(ButtonStyle.Danger)
      );
    
    await user.send({ embeds: [embed], components: [row] });
  } catch (error) {
    console.error(`خطأ في إرسال طلب التأكيد: ${error}`);
  }
}

function autoLogout(userId, totalMinutes) {
  const data = attendance.get(userId);
  const hours = (totalMinutes / 60).toFixed(2);
  
  unconfirmedLogs.push({
    userId,
    loginTime: data.loginTime,
    logoutTime: Date.now(),
    hours,
    reason: 'تسجيل خروج تلقائي - عدم تأكيد الحضور',
    date: new Date().toLocaleString('ar-SA')
  });
  
  data.totalHours += parseFloat(hours);
  data.loginTime = null;
  data.needsConfirmation = false;
  data.confirmationTime = null;
  
  notifyAutoLogout(userId, hours);
}

async function notifyAutoLogout(userId, hours) {
  try {
    const user = await client.users.fetch(userId);
    
    const embed = new EmbedBuilder()
      .setTitle('❌ تسجيل خروج تلقائي')
      .setDescription(config.messages.autoLogout)
      .addFields(
        { name: 'عدد الساعات', value: `${hours} ساعة`, inline: true }
      )
      .setColor(config.colors.error)
      .setTimestamp();
    
    await user.send({ embeds: [embed] });
  } catch (error) {
    console.error(`خطأ في إرسال إشعار الخروج التلقائي: ${error}`);
  }
}

// معالجة تسجيل الدخول
async function handleLogin(message) {
  const userId = message.author.id;
  
  if (!attendance.has(userId)) {
    attendance.set(userId, { loginTime: null, totalHours: 0, needsConfirmation: false });
  }
  
  const data = attendance.get(userId);
  
  if (data.loginTime) {
    return message.reply(config.messages.alreadyLoggedIn);
  }
  
  data.loginTime = Date.now();
  data.needsConfirmation = false;
  
  const embed = new EmbedBuilder()
    .setTitle('✅ تسجيل الدخول')
    .setDescription(config.messages.loginSuccess)
    .addFields(
      { name: 'الموظف', value: message.author.username, inline: true },
      { name: 'الوقت', value: new Date().toLocaleString('ar-SA'), inline: true }
    )
    .setColor(config.colors.success)
    .setTimestamp();
  
  await message.reply({ embeds: [embed] });
}

// معالجة تسجيل الخروج
async function handleLogout(message) {
  const userId = message.author.id;
  const data = attendance.get(userId);
  
  if (!data || !data.loginTime) {
    return message.reply(config.messages.notLoggedIn);
  }
  
  const now = Date.now();
  const minutesWorked = Math.floor((now - data.loginTime) / 60000);
  const hours = (minutesWorked / 60).toFixed(2);
  
  attendanceLogs.push({
    userId,
    username: message.author.username,
    loginTime: new Date(data.loginTime).toLocaleString('ar-SA'),
    logoutTime: new Date(now).toLocaleString('ar-SA'),
    hours,
    confirmed: !data.needsConfirmation
  });
  
  data.totalHours += parseFloat(hours);
  data.loginTime = null;
  data.needsConfirmation = false;
  
  const embed = new EmbedBuilder()
    .setTitle('👋 تسجيل الخروج')
    .setDescription(config.messages.logoutSuccess)
    .addFields(
      { name: 'الموظف', value: message.author.username, inline: true },
      { name: 'عدد الساعات', value: `${hours} ساعة`, inline: true },
      { name: 'الوقت', value: new Date().toLocaleString('ar-SA'), inline: true }
    )
    .setColor(config.colors.success)
    .setTimestamp();
  
  await message.reply({ embeds: [embed] });
}

// عرض لوحة التحكم
async function showDashboard(message) {
  const embed = new EmbedBuilder()
    .setTitle('📊 لوحة التحكم - نظام الحضور')
    .setColor(config.colors.primary)
    .setTimestamp();
  
  let loggedInUsers = '';
  let loggedOutUsers = '';
  let totalLoggedIn = 0;
  
  for (const [userId, data] of attendance) {
    try {
      const user = await client.users.fetch(userId);
      
      if (data.loginTime) {
        const minutes = Math.floor((Date.now() - data.loginTime) / 60000);
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        loggedInUsers += `**${user.username}**\n⏱️ ${hours}س ${mins}د | 📊 إجمالي: ${data.totalHours.toFixed(2)}ساعة\n\n`;
        totalLoggedIn++;
      } else {
        loggedOutUsers += `**${user.username}** - 📊 ${data.totalHours.toFixed(2)} ساعة\n`;
      }
    } catch (error) {
      console.error(`خطأ في جلب بيانات المستخدم: ${error}`);
    }
  }
  
  if (loggedInUsers) {
    embed.addFields({ name: `👥 المسجلين دخول (${totalLoggedIn})`, value: loggedInUsers });
  } else {
    embed.addFields({ name: '👥 المسجلين دخول', value: 'لا يوجد' });
  }
  
  if (loggedOutUsers) {
    embed.addFields({ name: '🚪 المسجلين خروج', value: loggedOutUsers });
  }
  
  embed.addFields(
    { name: '📝 عدد السجلات', value: `${attendanceLogs.length}`, inline: true },
    { name: '⚠️ الغير مؤكدين', value: `${unconfirmedLogs.length}`, inline: true },
    { name: '📋 طلبات الإجازات', value: `${leaveRequests.length}`, inline: true }
  );
  
  await message.reply({ embeds: [embed] });
}

// طلب إجازة
async function handleLeaveRequest(message, args) {
  if (args.length < 4) {
    return message.reply('❌ الاستخدام: `!طلب-اجازة [السبب] [تاريخ البداية] [تاريخ النهاية]`\nمثال: `!طلب-اجازة ظروف عائلية 2025-10-10 2025-10-15`');
  }
  
  const reason = args.slice(1, -2).join(' ');
  const startDate = args[args.length - 2];
  const endDate = args[args.length - 1];
  
  const request = {
    id: Date.now(),
    userId: message.author.id,
    username: message.author.username,
    type: 'leave',
    reason,
    startDate,
    endDate,
    status: 'pending',
    createdAt: new Date().toLocaleString('ar-SA')
  };
  
  leaveRequests.push(request);
  
  const embed = new EmbedBuilder()
    .setTitle('📝 طلب إجازة')
    .setDescription('تم تقديم طلب الإجازة بنجاح!')
    .addFields(
      { name: 'الموظف', value: message.author.username },
      { name: 'السبب', value: reason },
      { name: 'من', value: startDate, inline: true },
      { name: 'إلى', value: endDate, inline: true },
      { name: 'الحالة', value: '⏳ قيد المراجعة' }
    )
    .setColor(config.colors.info)
    .setTimestamp();
  
  await message.reply({ embeds: [embed] });
}

// طلب استقالة
async function handleResignation(message, args) {
  if (args.length < 3) {
    return message.reply('❌ الاستخدام: `!طلب-استقالة [السبب] [تاريخ الاستقالة]`\nمثال: `!طلب-استقالة فرصة أفضل 2025-11-01`');
  }
  
  const reason = args.slice(1, -1).join(' ');
  const date = args[args.length - 1];
  
  const request = {
    id: Date.now(),
    userId: message.author.id,
    username: message.author.username,
    type: 'resignation',
    reason,
    date,
    status: 'pending',
    createdAt: new Date().toLocaleString('ar-SA')
  };
  
  resignationRequests.push(request);
  
  const embed = new EmbedBuilder()
    .setTitle('📋 طلب استقالة')
    .setDescription('تم تقديم طلب الاستقالة')
    .addFields(
      { name: 'الموظف', value: message.author.username },
      { name: 'السبب', value: reason },
      { name: 'تاريخ الاستقالة', value: date },
      { name: 'الحالة', value: '⏳ قيد المراجعة' }
    )
    .setColor(config.colors.warning)
    .setTimestamp();
  
  await message.reply({ embeds: [embed] });
}

// عرض سجل الحضور
async function showAttendanceLogs(message) {
  if (attendanceLogs.length === 0) {
    return message.reply('❌ لا توجد سجلات حضور حتى الآن');
  }
  
  const embed = new EmbedBuilder()
    .setTitle('📋 سجل الحضور والانصراف')
    .setColor(config.colors.info)
    .setTimestamp();
  
  const recentLogs = attendanceLogs.slice(-10).reverse();
  
  let logsText = '';
  recentLogs.forEach(log => {
    logsText += `**${log.username}**\n`;
    logsText += `دخول: ${log.loginTime}\n`;
    logsText += `خروج: ${log.logoutTime}\n`;
    logsText += `الساعات: ${log.hours}ساعة ${log.confirmed ? '✅' : '⚠️'}\n\n`;
  });
  
  embed.setDescription(logsText || 'لا توجد سجلات');
  embed.setFooter({ text: `إجمالي السجلات: ${attendanceLogs.length}` });
  
  await message.reply({ embeds: [embed] });
}

// عرض سجل الغير مؤكدين
async function showUnconfirmedLogs(message) {
  if (unconfirmedLogs.length === 0) {
    return message.reply('✅ لا توجد سجلات لأشخاص لم يؤكدوا حضورهم');
  }
  
  const embed = new EmbedBuilder()
    .setTitle('⚠️ سجل الغير مؤكدين - تسجيل خروج تلقائي')
    .setColor(config.colors.error)
    .setTimestamp();
  
  let logsText = '';
  unconfirmedLogs.forEach(log => {
    logsText += `**المستخدم ID:** ${log.userId}\n`;
    logsText += `الساعات: ${log.hours}ساعة\n`;
    logsText += `السبب: ${log.reason}\n`;
    logsText += `التاريخ: ${log.date}\n\n`;
  });
  
  embed.setDescription(logsText);
  embed.setFooter({ text: `إجمالي: ${unconfirmedLogs.length} حالة` });
  
  await message.reply({ embeds: [embed] });
}

// عرض الطلبات (إجازات واستقالات)
async function showRequests(message) {
  const embed = new EmbedBuilder()
    .setTitle('📑 الطلبات المقدمة')
    .setColor(config.colors.primary)
    .setTimestamp();
  
  if (leaveRequests.length > 0) {
    let leavesText = '';
    leaveRequests.slice(-5).forEach(req => {
      leavesText += `**${req.username}**\n`;
      leavesText += `السبب: ${req.reason}\n`;
      leavesText += `من ${req.startDate} إلى ${req.endDate}\n`;
      leavesText += `الحالة: ${req.status === 'pending' ? '⏳ قيد المراجعة' : req.status}\n\n`;
    });
    embed.addFields({ name: '🏖️ طلبات الإجازات', value: leavesText });
  }
  
  if (resignationRequests.length > 0) {
    let resignText = '';
    resignationRequests.slice(-5).forEach(req => {
      resignText += `**${req.username}**\n`;
      resignText += `السبب: ${req.reason}\n`;
      resignText += `التاريخ: ${req.date}\n`;
      resignText += `الحالة: ${req.status === 'pending' ? '⏳ قيد المراجعة' : req.status}\n\n`;
    });
    embed.addFields({ name: '📋 طلبات الاستقالة', value: resignText });
  }
  
  if (leaveRequests.length === 0 && resignationRequests.length === 0) {
    embed.setDescription('لا توجد طلبات حتى الآن');
  }
  
  await message.reply({ embeds: [embed] });
}

// قائمة المساعدة
async function showHelp(message) {
  const embed = new EmbedBuilder()
    .setTitle('📖 قائمة الأوامر - نظام إدارة الحضور')
    .setDescription('جميع الأوامر المتاحة في البوت')
    .setColor(config.colors.primary)
    .addFields(
      { 
        name: '🔐 أوامر الحضور', 
        value: '`!تسجيل-دخول` أو `!login` - تسجيل الدخول\n`!تسجيل-خروج` أو `!logout` - تسجيل الخروج' 
      },
      { 
        name: '📊 أوامر العرض', 
        value: '`!داشبورد` أو `!dashboard` - عرض لوحة التحكم\n`!سجل-الحضور` أو `!logs` - عرض سجل الحضور\n`!الغير-مؤكدين` أو `!unconfirmed` - عرض سجل الغير مؤكدين\n`!الطلبات` أو `!requests` - عرض جميع الطلبات' 
      },
      { 
        name: '📝 أوامر الطلبات', 
        value: '`!طلب-اجازة [السبب] [من] [إلى]` - تقديم طلب إجازة\n`!طلب-استقالة [السبب] [التاريخ]` - تقديم طلب استقالة' 
      },
      { 
        name: '❓ معلومات', 
        value: '`!مساعدة` أو `!help` - عرض هذه القائمة' 
      }
    )
    .setFooter({ text: 'نظام إدارة الحضور والانصراف' })
    .setTimestamp();
  
  await message.reply({ embeds: [embed] });
}

// معالجة الرسائل
client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  
  const args = message.content.trim().split(/ +/);
  const command = args[0].toLowerCase();
  
  try {
    switch(command) {
      case '!تسجيل-دخول':
      case '!login':
        await handleLogin(message);
        break;
        
      case '!تسجيل-خروج':
      case '!logout':
        await handleLogout(message);
        break;
        
      case '!داشبورد':
      case '!dashboard':
        await showDashboard(message);
        break;
        
      case '!طلب-اجازة':
      case '!leave':
        await handleLeaveRequest(message, args);
        break;
        
      case '!طلب-استقالة':
      case '!resign':
        await handleResignation(message, args);
        break;
        
      case '!سجل-الحضور':
      case '!logs':
        await showAttendanceLogs(message);
        break;
        
      case '!الغير-مؤكدين':
      case '!unconfirmed':
        await showUnconfirmedLogs(message);
        break;
        
      case '!الطلبات':
      case '!requests':
        await showRequests(message);
        break;
        
      case '!مساعدة':
      case '!help':
        await showHelp(message);
        break;
    }
  } catch (error) {
    console.error(`خطأ في معالجة الأمر: ${error}`);
    message.reply('❌ حدث خطأ أثناء تنفيذ الأمر');
  }
});

// معالجة الأزرار
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  
  const userId = interaction.user.id;
  const data = attendance.get(userId);
  
  if (interaction.customId === 'confirm_presence') {
    if (data) {
      data.needsConfirmation = false;
      data.confirmationTime = null;
      
      await interaction.reply({
        content: config.messages.confirmationSuccess,
        ephemeral: true
      });
    }
  } else if (interaction.customId === 'cancel_presence') {
    if (data && data.loginTime) {
      const minutesWorked = Math.floor((Date.now() - data.loginTime) / 60000);
      autoLogout(userId, minutesWorked);
      
      await interaction.reply({
        content: '✅ تم تسجيل خروجك',
        ephemeral: true
      });
    }
  }
});

// تسجيل دخول البوت
client.login(config.bot.token);