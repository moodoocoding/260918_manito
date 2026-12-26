const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdir } = require("node:fs/promises");
const evidence = path.join(__dirname, "../node_modules/.wa-shots");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function journey({ page:p, classCode, student, group, reader, step, mobile }) {
  const round = group.collection("rounds").doc();
  await round.set({
    status: "revealed", title:"가상 활동", startsAt:new Date(Date.now()-600000), endsAt:new Date(),
    activityDates:[],missionPlan:[],
  });
  await round.collection("participants").doc(student.studentUid).set({participationStatus:"active"});
  await group.update({name:"가상".repeat(20),lastRoundId:round.id});
  const widths = reader ? [1280] : mobile ? [360,390] : [320,390,768,1280];
  const check = async (name, regex) => {
    if (!reader) return;
    // Match only fixed control labels. Never print or persist screen reader output.
    const announced = async () => regex.test((await reader.spokenPhraseLog()).join(" ").replace(/\s/g,""));
    if (name !== "receipt" && !await announced() && await p.evaluate(()=>document.hasFocus())) {
      await reader.perform(reader.keyboardCommands.reportCurrentFocus);
    }
    const found = await announced();
    if (!found) {
      const log = await reader.spokenPhraseLog();
      console.log("speech diagnostic",log.length,await p.evaluate(()=>document.hasFocus()),["학급","코드","개인","입장","월드","도움","선생님","요청","마치기","전할","걱정"].filter(t=>log.join("").includes(t)));
      throw new Error("speech-" + name);
    }
    console.log("NVDA confirmed", name);
    await reader.clearSpokenPhraseLog();
  };
  const focused = async locator => {
    await locator.waitFor();
    step("focus "+await locator.evaluate(el=>el.tagName+"."+el.className.slice(0,32)));
    await p.waitForFunction(el => document.activeElement === el, await locator.elementHandle(), {timeout:4000}).catch(async err => {
      console.log("actual", await p.evaluate(()=>document.activeElement.tagName+"."+document.activeElement.className.slice(0,32)));
      throw err;
    });
    assert.equal(await locator.evaluate(el => {
      const b=el.getBoundingClientRect();
      return b.height>0 && b.bottom>0 && b.top<innerHeight && b.left>=-1 && b.right<=innerWidth+1;
    }),true);
  };
  const key = async (k, until) => {
    const action = async () => {
      await p.keyboard.press(k);
      if (until) await until.waitFor();
    };
    if (!reader) return action();
    await reader.capture(action, {capture:true,captureOptions:{initialTimeout:3000}});
  };
  const tabTo = async (locator, backward=false) => {
    for (let i=0; i<20; ++i) {
      if (await locator.evaluate(el=>el===document.activeElement)) return focused(locator);
      await key(backward?"Shift+Tab":"Tab");
    }
    throw new Error("focus");
  };
  const shot = async name => {
    if (reader) return;
    await p.evaluate(()=>document.fonts.ready);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await mkdir(evidence,{recursive:true});
    await p.screenshot({path:path.join(evidence, name+"-"+(mobile?"touch-":"")+p.viewportSize().width+".png"),
      animations:"disabled", mask:[p.locator(".context-badge"),p.locator(".student-secret")]});
  };
  const button = name => p.getByRole("button",{name,exact:true});
  const code=p.locator("#student-class-code");
  const card=p.locator("#student-card-code");
  const remember=p.locator("#student-remember-me");
  await p.goto("http://127.0.0.1:5189/student");
  await code.waitFor();
  await p.bringToFront();
  if (reader) {
    step("NVDA start");
    await reader.start({capture:true,settings:{general:{language:"ko"},speech:{synth:"noSpeech"}}});
  }
  try {
    if (reader) {
      await pause(1500);
      await p.bringToFront();
      await p.reload();
      await code.waitFor();
      await pause(2000);
      await reader.clearSpokenPhraseLog();
    }
    for (const width of widths) {
      step("login "+width);
      await p.setViewportSize({width,height:844});
      await shot("login");
      const submit=button("입장하기");
      if (width===390) assert.ok(await submit.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
      if (mobile) {
        await p.locator('label[for="student-remember-me"]').tap();
        assert.ok(await remember.isChecked());
        await p.locator('label[for="student-remember-me"]').tap();
        await code.fill(classCode);
        await card.fill(student.cardCode);
        await submit.tap();
      } else {
        await tabTo(code);
        await check("class",/학급코드/);
        await p.keyboard.type(classCode);
        await key("Tab");
        await focused(button("코드 보기"));
        await key("Tab");
        await focused(card);
        await check("personal",/개인카드코드/);
        if(width===320) {
          await p.keyboard.type("0");
          await key("Enter");
          await focused(p.locator("#student-login-error"));
          await key("Shift+Tab");
          await tabTo(card,true);
          await key("Control+a");
        }
        await p.keyboard.type(student.cardCode);
        await key("Tab");
        await focused(remember);
        await check("shared",/로그인기억하기/);
        assert.equal(await remember.isChecked(),false);
        await key("Space");
        assert.equal(await remember.isChecked(),true);
        await key("Space");
        await key("Tab");
        await focused(submit);
        await check("enter",/입장하기/);
        await key("Enter",p.locator(".classroom-heading h1"));
      }
      step("village "+width);
      await focused(p.locator(".classroom-heading h1"));
      await check("village",/우리반월드/);
      if(mobile) {
        await shot("village");
        await button("선생님 도움").tap();
      } else {
        await key("Tab");
        await focused(button("선생님 도움"));
        await check("help",/선생님도움/);
        await shot("village");
        await key("Enter");
      }
      step("help "+width);
      await focused(p.locator(".world-page-header h1"));
      const select = p.locator(".help-request select");
      const note = p.locator(".help-request textarea");
      const send=button("도움 요청하기");
      await send.waitFor();
      if (mobile) {
        await shot("help");
        await send.tap();
      } else {
        await tabTo(select);
        await check("reason",/어떤일이걱정되나요/);
        await key("ArrowDown");
        await key("Escape");
        assert.equal(await select.evaluate(el=>el.selectedIndex),1);
        await key("Tab");
        await focused(note);
        await check("note",/더전할말/);
        await p.keyboard.insertText(reader ? "도와주세요" : "가".repeat(260));
        await key("Tab");
        await focused(send);
        await check("submit",/도움요청하기/);
        await shot("help");
        await key("Enter",p.getByText("선생님께 도움을 요청했어요.",{exact:true}));
      }
      step("sent "+width);
      await p.getByText("선생님께 도움을 요청했어요.",{exact:true}).waitFor();
      await check("receipt",/도움을요청했어요/);
      await send.waitFor();
      assert.equal(await note.inputValue(),"");
      if(mobile) await button("활동 마치기").tap();
      else {
        await focused(send);
        await tabTo(button("활동 마치기"),true);
        await check("exit",/활동마치기/);
        await key("Enter",code);
      }
      await focused(code);
      await check("signed-out",/학급코드/);
      assert.equal(await code.inputValue(),"");
      assert.equal(await card.inputValue(),"");
      assert.equal(await remember.isChecked(),false);
    }
  } finally {
    if (reader) await reader.stop();
  }
  assert.equal((await round.collection("helpSecrets").get()).size,widths.length);
}
module.exports={ journey };
