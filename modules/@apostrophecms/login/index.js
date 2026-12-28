// Where Apostrophe's OAuth server (Claude's connection, LGC-207) sends someone
// who isn't signed in: the church's sign-in page, not Apostrophe's own admin
// login, which members have no way to use. Apostrophe asks for exactly this override from
// a site that replaces the login page. Nothing else uses it: the admin login is
// still `/login`.
module.exports = {
  extendMethods(self) {
    return {
      getLoginUrl(_super) {
        const login = _super();
        const signin = self.apos.churchSignin;
        return login && signin ? signin.signinPath() : login;
      }
    };
  }
};
