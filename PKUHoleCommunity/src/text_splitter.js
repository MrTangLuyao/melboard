// regexp should match the WHOLE segmented part
export const PID_RE =
  /(^|[^\d\u20e3\ufe0e\ufe0f])([1-9]\d{4,6})(?![\d\u20e3\ufe0e\ufe0f])/g;
// \u628a\u7c98\u8d34\u8fdb\u5e16\u5b50\u6587\u672c\u91cc\u7684\u300c\u6811\u6d1e\u6c38\u4e45\u94fe\u63a5\u300d\u8bc6\u522b\u6210\u5185\u90e8 PID \u94fe\u63a5\u3002
// \u6307\u5411\u672c\u5730\u5f00\u53d1\u57df\u540d\uff1b\u4ee5\u540e\u6362\u6b63\u5f0f\u57df\u540d\u65f6\u6539\u8fd9\u91cc\u5373\u53ef\u3002
export const URL_PID_RE =
  /((?:https?:\/\/)?127\.0\.0\.1:3001\/?#(?:#|%23)?([1-9]\d{4,6}))(?!\d|\u20e3|\ufe0e|\ufe0f)/g;
// 话题标签：帖子/评论正文里的 #关键词（排除纯数字，避免与树洞号混淆）。点击按标签搜索。
export const TAG_RE = /(^|\s)(#(?=\d*[^\d#\s])[^#\s]{1,32})/g;
export const URL_RE =
  /(^|[^.@a-zA-Z0-9_])((?:https?:\/\/)?(?:(?:[\w-]+\.)+[a-zA-Z]{2,3}|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d{1,5})?(?:\/[\w~!@#$%^&*\-_=+[\]{};:,./?|]*)?)(?![a-zA-Z0-9])/gi;

export function split_text(txt, rules) {
  // rules: [['name',/regex/],...]
  // return: [['name','part'],[null,'part'],...]

  txt = [[null, txt]];
  rules.forEach((rule) => {
    const [name, regex] = rule;
    txt = [].concat.apply(
      [],
      txt.map((part) => {
        const [rule, content] = part;
        if (rule)
          // already tagged by previous rules
          return [part];
        else {
          return content
            .split(regex)
            .map((seg) => (regex.test(seg) ? [name, seg] : [null, seg]))
            .filter(([name, seg]) => name !== null || seg);
        }
      }),
    );
  });
  return txt;
}
