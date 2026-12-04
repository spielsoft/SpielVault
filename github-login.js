// The token stays in this page unless the user explicitly remembers it on this browser.
window.githubLogin = (() => {
  function tokenUrl(repository = '') {
    const url = new URL('https://github.com/settings/personal-access-tokens/new');
    url.searchParams.set('name','SpielVault');
    url.searchParams.set('contents','write');
    url.searchParams.set('expires_in','30');
    const owner = String(repository).trim().split('/')[0];
    if (/^[a-z\d][a-z\d-]*$/i.test(owner)) url.searchParams.set('target_name',owner);
    return url.href;
  }
  async function connect({repository,token,remember = false} = {}) {
    if (typeof token !== 'string' || !/^github_pat_[a-z\d_]+$/i.test(token.trim())) {
      throw new Error('Enter a fine-grained GitHub personal access token for the selected vault repository.');
    }
    return window.githubVault.open({repository,token,remember:remember === true});
  }
  return {tokenUrl,connect,
    restore:id => window.githubVault.restore(id),
    cached:id => window.githubVault.cached(id),
    forget:id => window.githubVault.forget(id)};
})();
